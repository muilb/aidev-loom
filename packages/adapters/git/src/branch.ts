// Tên branch của session (F10 R1): `aidev/<user>/<seq>-<slug>`, namespace của dev, chống trùng local + remote.
import fs from 'node:fs/promises';
import path from 'node:path';
import { BRANCH_LIMITS, BranchUserSchema, redactSecrets, slugify } from '@aidev/contracts';
import { NETWORK_TIMEOUT_MS, WorkspaceError, type GitClient } from './git.ts';

/** Slug tiêu đề session ≤ 40, che khoá trước khi rút gọn (INV-12); tiêu đề không còn ký tự nào (ví dụ toàn tiếng Nhật) → id workflow (R1, AC-10-10). */
export function sessionSlug(title: string, workflowId: string): string {
  return slugify(redactSecrets(title), BRANCH_LIMITS.slug) || slugify(workflowId, BRANCH_LIMITS.slug) || 'session';
}

export type NamespaceSource = 'setting' | 'gh' | 'email';

export interface NamespaceRequest {
  repo: string;
  /** Giá trị dev đặt ở Projects › Tổng quan (F12 R3c); `null` = tự xác định. */
  configured?: string | null;
  /** Hỏi login `gh` (`ghLogin`, hoặc `GhLoginReader.read` để khỏi hỏi lại mỗi lần). Máy không có `gh` → bỏ qua bước này. */
  login?: ((cwd: string) => Promise<string | null>) | null;
}

/**
 * Namespace `<user>` (R1): giá trị dev đặt → login `gh` → phần trước `@` của `user.email` (repo rồi global), slug ≤ 20.
 * Không xác định được → `null` (cổng tạo session báo lỗi cấu hình, T-10-08).
 */
export async function resolveNamespace(git: GitClient, req: NamespaceRequest): Promise<{ user: string; source: NamespaceSource } | null> {
  const pick = (raw: string | null | undefined): string | null => {
    const s = raw ? slugify(raw, BRANCH_LIMITS.user) : '';
    return s !== '' && BranchUserSchema.safeParse(s).success ? s : null;
  };
  const set = pick(req.configured);
  if (set) return { user: set, source: 'setting' };
  const login = req.login ? pick(await req.login(req.repo).catch(() => null)) : null;
  if (login) return { user: login, source: 'gh' };
  const email = await git.run(req.repo, ['config', '--get', 'user.email'], { okCodes: [0, 1] });
  const local = pick(email.exitCode === 0 ? (email.stdout.trim().split('@')[0] ?? '') : '');
  return local ? { user: local, source: 'email' } : null;
}

export interface BranchNameRequest {
  repo: string;
  user: string;
  seq: number;
  title: string;
  workflowId: string;
}

/**
 * Tên còn file `.lock` dưới `<user>/`: git khác đang ghi branch đó, hoặc git bị ngắt giữa lúc tạo nên file còn lại mãi (T-10-47). Không phân
 * biệt được hai trường hợp nên không xoá file (INV-19), chỉ coi tên là đã dùng.
 */
async function lockedNames(git: GitClient, repo: string, user: string): Promise<string[]> {
  const common = path.resolve(repo, await git.out(repo, ['rev-parse', '--git-common-dir']));
  const names = await fs.readdir(path.join(common, 'refs', 'heads', 'aidev', user)).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return [];
    throw e;
  });
  return names.filter((n) => n.endsWith('.lock')).map((n) => `aidev/${user}/${n.slice(0, -'.lock'.length)}`);
}

/** Branch trên `origin` khớp `patterns`; không có remote / không đọc được → rỗng (push sẽ không bao giờ force, R5). */
async function remoteHeads(git: GitClient, repo: string, patterns: readonly string[], timeoutMs = NETWORK_TIMEOUT_MS): Promise<string[]> {
  const url = await git.run(repo, ['config', '--get', 'remote.origin.url'], { okCodes: [0, 1] });
  if (url.exitCode !== 0) return [];
  try {
    const out = await git.out(repo, ['ls-remote', '--heads', 'origin', ...patterns], { timeoutMs });
    return out
      .split('\n')
      .map((l) => l.split('\t')[1] ?? '')
      .filter((r) => r.startsWith('refs/heads/'))
      .map((r) => r.slice('refs/heads/'.length));
  } catch {
    return [];
  }
}

/** Hỏi thêm một lần lúc tạo session nên chờ ngắn; mạng chậm thì bỏ qua. */
const TAKEN_TIMEOUT_MS = 5_000;

/**
 * Branch tên đúng `aidev` hoặc `aidev/<user>`, ở local hoặc trên `origin`; git không cho có branch nào bên dưới nó, nên hậu tố không giúp
 * được. `remote` = chỉ có trên `origin`: tạo branch được nhưng không đẩy được. `null` = không có, hoặc không đọc kịp `origin`.
 */
export async function namespaceTaken(git: GitClient, repo: string, user: string) {
  const names = ['aidev', `aidev/${user}`];
  for (const branch of names) {
    if ((await git.run(repo, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], { okCodes: [0, 1] })).exitCode === 0) return { branch, remote: false };
  }
  const found = new Set(await remoteHeads(git, repo, names.map((n) => `refs/heads/${n}`), TAKEN_TIMEOUT_MS));
  const branch = names.find((n) => found.has(n));
  return branch === undefined ? null : { branch, remote: true };
}

/** Tên branch khớp `names` (có thể có `*`) đang dùng ở local hoặc trên `origin`, hay đang bị khoá. */
async function takenNames(git: GitClient, { repo, user }: { repo: string; user: string }, names: readonly string[]): Promise<Set<string>> {
  if (!BranchUserSchema.safeParse(user).success) throw new WorkspaceError('namespace_violation', `Namespace không hợp lệ: ${user}`);
  const refs = names.map((n) => `refs/heads/${n}`);
  const local = await git.out(repo, ['for-each-ref', '--format=%(refname:strip=2)', ...refs]);
  return new Set([...local.split('\n'), ...(await lockedNames(git, repo, user)), ...(await remoteHeads(git, repo, refs))]);
}

/** `aidev/<user>/<seq>-<slug>`; trùng ở local hoặc trên `origin`, hoặc đang bị khoá → hậu tố `-2`, `-3`… (R1, AC-10-13). */
export async function branchName(git: GitClient, req: BranchNameRequest): Promise<string> {
  if (!Number.isSafeInteger(req.seq) || req.seq < 1) throw new WorkspaceError('git_failed', `seq không hợp lệ: ${req.seq}`);
  const base = `aidev/${req.user}/${req.seq}-${sessionSlug(req.title, req.workflowId)}`;
  const taken = await takenNames(git, req, [base, `${base}-*`]);
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

/** `aidev/<user>/memory-<n>` (F15 R39), `n` nhỏ nhất từ `from` chưa ai dùng. */
export async function memoryBranchName(git: GitClient, req: { repo: string; user: string; from: number }): Promise<string> {
  const base = `aidev/${req.user}/memory-`;
  const taken = await takenNames(git, req, [`${base}*`]);
  let n = Math.max(1, req.from);
  while (taken.has(`${base}${n}`)) n++;
  return `${base}${n}`;
}
