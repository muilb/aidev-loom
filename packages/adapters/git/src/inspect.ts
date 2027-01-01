// Kiểm repo khi thêm project (F12 R1, plan F12 §1): chỉ đọc, trừ `fetchBranch` (fetch một branch, giữ khoá repo — INV-19).
// Hình dạng kết quả khớp cổng `RepoInspector` của kernel/project (kiểu cấu trúc; adapter không cần import kernel).
import fs from 'node:fs';
import path from 'node:path';
import { type FetchError, fetchError } from './fetch-why.ts';
import { type GitClient, NETWORK_TIMEOUT_MS } from './git.ts';
import { dropHalfRecords } from './creating-mark.ts';
import { RepoMutex } from './lock.ts';
import { type OriginRecord, originRecord, readOrigin, stripCredentials } from './origin-address.ts';

export { stripCredentials };

export interface GitIdentityInfo {
  name: string;
  email: string;
}

export type RepoInspectionResult =
  | { kind: 'not_repo' }
  | { kind: 'not_root'; root: string }
  | {
      kind: 'ok';
      root: string;
      hasCommit: boolean;
      identity: GitIdentityInfo | null;
      remote: string | null;
      /** Nơi lấy về và nơi đẩy lên thật của `origin`, đã bỏ đăng nhập; null = không có `origin`. */
      origin: OriginRecord | null;
      remoteDefaultBranch: string | null;
      /** `origin` có trả lời trong {@link REMOTE_HEAD_TIMEOUT_MS}; không có `origin` → false. */
      remoteReachable: boolean;
      headBranch: string | null;
      usesLfs: boolean;
      lfsAvailable: boolean;
      hasSubmodules: boolean;
    };

/**
 * Chờ `origin` trả lời lúc thêm project (T-12-64). Ngắn hơn hẳn `NETWORK_TIMEOUT_MS`: câu hỏi chỉ vài trăm byte, và remote im lặng (VPN rớt)
 * thì vẫn thêm được project bằng dữ liệu trên máy. Người dùng bấm "Fetch lại" sau, với hạn dài.
 */
export const REMOTE_HEAD_TIMEOUT_MS = 15_000;

export interface RepoInspectorOptions {
  git: GitClient;
  /** Dùng chung với GitWorkspace để fetch không chạy song song lệnh ghi khác trên cùng repo. */
  mutex?: RepoMutex;
  /** Test: thay {@link REMOTE_HEAD_TIMEOUT_MS}. */
  remoteHeadTimeoutMs?: number;
}

/** Đường dẫn thật (giải 8.3 / symlink) để so gốc repo; không tồn tại → resolve thường. */
function real(p: string): string {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
}

function sameDir(a: string, b: string): boolean {
  const norm = (p: string) => {
    const r = real(p).replace(/[\\/]+$/, '');
    return process.platform === 'win32' ? r.toLowerCase() : r;
  };
  return norm(a) === norm(b);
}


/** Nơi lấy về và nơi đẩy lên của `origin` sau `insteadOf`, `pushurl`, đã bỏ đăng nhập (F10 R5); null = không có `origin`. */
async function originOf(git: GitClient, root: string): Promise<OriginRecord | null> {
  const at = await readOrigin(git, root).catch(() => null);
  return at === null ? null : originRecord(at);
}

const SAFE_BRANCH = /^(?!-)(?!.*\.\.)[^\s~^:?*[\\]+$/;

/** Đọc `git config -z`: mỗi mục là khoá, xuống dòng, giá trị; khoá đặt nhiều nơi thì mục cuối có hiệu lực, như `--get`. */
function identityIn(config: string): GitIdentityInfo | null {
  const last = (key: string) => config.split('\0').findLast((e) => e.startsWith(`${key}\n`))?.slice(key.length + 1).trim();
  const [name, email] = [last('user.name'), last('user.email')];
  return name && email ? { name, email } : null;
}

/** Câu trả lời của `ls-remote --symref origin HEAD`; `null` = không trả lời. */
const readSymref = (ls: string | null): { reachable: boolean; branch: string | null } => ({
  reachable: ls !== null, branch: ls?.match(/^ref:\s+refs\/heads\/(\S+)\s+HEAD/m)?.[1] ?? null,
});

function usesLfs(root: string): boolean {
  try {
    return /filter=lfs/.test(fs.readFileSync(path.join(root, '.gitattributes'), 'utf8'));
  } catch {
    return false;
  }
}

export function createRepoInspector(o: RepoInspectorOptions) {
  const { git } = o;
  const mutex = o.mutex ?? new RepoMutex();

  /** stdout đã trim nếu exit 0, ngược lại null (không ném). */
  const tryOut = async (cwd: string, args: readonly string[], timeoutMs?: number, signal?: AbortSignal): Promise<string | null> => {
    try {
      const res = await git.run(cwd, args, { okCodes: [0, 1, 2, 128, 129], ...(timeoutMs ? { timeoutMs } : {}), ...(signal ? { signal } : {}) });
      return res.exitCode === 0 ? res.stdout.trim() : null;
    } catch {
      return null;
    }
  };

  async function identity(root: string): Promise<GitIdentityInfo | null> {
    return identityIn((await tryOut(root, ['config', '-z', '--get-regexp', '^user\\.(name|email)$'])) ?? '');
  }

  /** Hỏi `origin` branch mặc định, với hạn ngắn, hoặc hạn mạng thường khi hỏi ngầm; không đọc `origin/HEAD` trên máy vì nó có thể đã cũ (T-12-69). */
  const remoteDefault = async (root: string, background?: AbortSignal): Promise<{ reachable: boolean; branch: string | null }> =>
    readSymref(await tryOut(root, ['ls-remote', '--symref', 'origin', 'HEAD'], background ? NETWORK_TIMEOUT_MS : (o.remoteHeadTimeoutMs ?? REMOTE_HEAD_TIMEOUT_MS), background));

  /** Branch mặc định: `origin/HEAD` trên máy trước, không có thì theo câu trả lời của remote. Luôn hỏi remote một lần, để biết có fetch được không. */
  async function remoteHead(root: string): Promise<{ remoteDefaultBranch: string | null; remoteReachable: boolean }> {
    // Tên đầy đủ: `--short` thành `remotes/origin/main` khi có branch / tag local tên `origin/main` (review #252).
    const local = await tryOut(root, ['symbolic-ref', '-q', 'refs/remotes/origin/HEAD']);
    const known = local?.startsWith('refs/remotes/origin/') ? local.slice('refs/remotes/origin/'.length) : null;
    const asked = await remoteDefault(root);
    return { remoteDefaultBranch: known ?? asked.branch, remoteReachable: asked.reachable };
  }

  async function remote(root: string): Promise<string | null> {
    const url = await tryOut(root, ['config', '--get', 'remote.origin.url']);
    return url ? stripCredentials(url) : null;
  }

  async function inspect(dir: string): Promise<RepoInspectionResult> {
    const abs = path.resolve(dir);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) return { kind: 'not_repo' };
    const top = await tryOut(abs, ['rev-parse', '--show-toplevel']);
    if (!top) return { kind: 'not_repo' };
    const root = path.resolve(real(top));
    if (!sameDir(root, abs)) return { kind: 'not_root', root };
    const hasCommit = (await tryOut(root, ['rev-parse', '--verify', '-q', 'HEAD^{commit}'])) !== null;
    const url = await remote(root);
    const lfs = usesLfs(root);
    return {
      kind: 'ok',
      root,
      hasCommit,
      identity: await identity(root),
      remote: url,
      origin: url ? await originOf(git, root) : null,
      ...(url ? await remoteHead(root) : { remoteDefaultBranch: null, remoteReachable: false }),
      headBranch: await tryOut(root, ['symbolic-ref', '-q', '--short', 'HEAD']),
      usesLfs: lfs,
      lfsAvailable: lfs ? (await tryOut(root, ['lfs', 'version'])) !== null : false,
      hasSubmodules: fs.existsSync(path.join(root, '.gitmodules')),
    };
  }

  async function fetchBranch(root: string, branch: string): Promise<{ ok: true } | ({ ok: false } & FetchError)> {
    if (!SAFE_BRANCH.test(branch)) return { ok: false, why: 'other', text: '' };
    try {
      const common = await git.out(root, ['rev-parse', '--git-common-dir']);
      const dir = real(path.resolve(root, common));
      await mutex.run(dir.toLowerCase(), () =>
        (dropHalfRecords(dir), git.run(root, ['fetch', '--no-tags', '--recurse-submodules=no', '--quiet', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`], {
          timeoutMs: NETWORK_TIMEOUT_MS,
        })),
      );
      return { ok: true };
    } catch (e) {
      return { ok: false, ...fetchError(e) };
    }
  }

  return { inspect, fetchBranch, remote, origin: (root: string) => originOf(git, root), identity, remoteDefault };
}
export type RepoInspectorImpl = ReturnType<typeof createRepoInspector>;
