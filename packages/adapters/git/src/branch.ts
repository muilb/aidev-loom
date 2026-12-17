// Tên branch của session (F10 R1): `aidev/<user>/<seq>-<slug>`, namespace của dev, chống trùng local + remote.
import { BRANCH_LIMITS, BranchUserSchema } from '@aidev/contracts';
import { NETWORK_TIMEOUT_MS, WorkspaceError, type GitClient } from './git.ts';
import { ghLogin, type GhClient } from './gh.ts';

/**
 * Slug theo R1: bỏ dấu tiếng Việt (`đ` → `d`), chữ thường, ký tự ngoài `[a-z0-9]` thành `-`, gộp `-`, bỏ `-` ở hai đầu,
 * cắt tối đa `max` ký tự. Không còn ký tự nào → chuỗi rỗng.
 */
export function slugify(text: string, max: number): string {
  return text
    .replace(/[đĐ]/g, 'd')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/, '');
}

/** Slug tiêu đề session ≤ 40; tiêu đề không còn ký tự nào (ví dụ toàn tiếng Nhật) → id workflow (R1, AC-10-10). */
export function sessionSlug(title: string, workflowId: string): string {
  return slugify(title, BRANCH_LIMITS.slug) || slugify(workflowId, BRANCH_LIMITS.slug) || 'session';
}

export type NamespaceSource = 'setting' | 'gh' | 'email';

export interface NamespaceRequest {
  repo: string;
  /** Giá trị dev đặt ở Projects › Tổng quan (F12 R3c); `null` = tự xác định. */
  configured?: string | null;
  /** Không có `gh` → bỏ qua bước login `gh`. */
  gh?: GhClient | null;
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
  const login = req.gh ? pick(await ghLogin(req.gh, req.repo).catch(() => null)) : null;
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

/** Branch đã có trên `origin` khớp `<base>` hoặc `<base>-*`; không có remote / không đọc được → rỗng (push sẽ không bao giờ force, R5). */
async function remoteTaken(git: GitClient, repo: string, base: string): Promise<string[]> {
  const url = await git.run(repo, ['config', '--get', 'remote.origin.url'], { okCodes: [0, 1] });
  if (url.exitCode !== 0) return [];
  try {
    const out = await git.out(repo, ['ls-remote', '--heads', 'origin', `refs/heads/${base}`, `refs/heads/${base}-*`], {
      timeoutMs: NETWORK_TIMEOUT_MS,
    });
    return out
      .split('\n')
      .map((l) => l.split('\t')[1] ?? '')
      .filter((r) => r.startsWith('refs/heads/'))
      .map((r) => r.slice('refs/heads/'.length));
  } catch {
    return [];
  }
}

/** `aidev/<user>/<seq>-<slug>`; trùng ở local hoặc trên `origin` → hậu tố `-2`, `-3`… (R1, AC-10-13). */
export async function branchName(git: GitClient, req: BranchNameRequest): Promise<string> {
  if (!BranchUserSchema.safeParse(req.user).success) {
    throw new WorkspaceError('namespace_violation', `Namespace không hợp lệ: ${req.user}`);
  }
  if (!Number.isSafeInteger(req.seq) || req.seq < 1) throw new WorkspaceError('git_failed', `seq không hợp lệ: ${req.seq}`);
  const base = `aidev/${req.user}/${req.seq}-${sessionSlug(req.title, req.workflowId)}`;
  const local = await git.out(req.repo, ['for-each-ref', '--format=%(refname:strip=2)', `refs/heads/${base}`, `refs/heads/${base}-*`]);
  const taken = new Set([...local.split('\n'), ...(await remoteTaken(git, req.repo, base))]);
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}
