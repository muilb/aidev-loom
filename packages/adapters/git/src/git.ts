// Gọi git: execFile qua ProcessRunner (không shell, env allowlist, Job Object), cấu hình an toàn cố định.
// 02 §14.1, F10 R2/R3, 01 §6.2 (L4). Spike S6 — ADR-006.
import path from 'node:path';
import type { BinaryRunRequest } from '@aidev/adapter-process';
import type { AbortSignalLike, ProcessResult, ProcessRunner, WorkspaceErrorReason } from '@aidev/contracts';
import { refsMoved, viewTimeoutMs } from './ref-view.ts';

export const LOCAL_TIMEOUT_MS = 120_000;
export const NETWORK_TIMEOUT_MS = 300_000;

/** Lỗi workspace (F10: `failed: workspace_error`, resumable). */
export class WorkspaceError extends Error {
  readonly code = 'workspace_error';
  readonly reason: WorkspaceErrorReason;
  constructor(reason: WorkspaceErrorReason, message: string) {
    super(message);
    this.name = 'WorkspaceError';
    this.reason = reason;
  }
}

const FULL_SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

export const isFullSha = (s: string): boolean => FULL_SHA.test(s);

/** `sha` phải là sha đầy đủ (40 / 64 ký tự hex), để chuỗi bắt đầu bằng `-` hay một ref không thành đối số lạ của git. */
export function assertFullSha(sha: string, what = 'sha'): void {
  if (!isFullSha(sha)) throw new WorkspaceError('git_failed', `${what} không phải sha đầy đủ: ${sha}`);
}

/** Bản ghi worktree mà git ghi dở làm hỏng lệnh của cả repo (T-10-49); app không chắc là của mình nên không tự xoá. */
function brokenRecord(cwd: string, stderr: string): string {
  const dir = /failed to read (.+[\\/]worktrees[\\/][^\\/]+)[\\/]commondir/.exec(stderr)?.[1];
  if (dir === undefined) return '';
  const shown = path.resolve(cwd, dir).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, (c) => `⟨U+${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}⟩`);
  return ` Thư mục "${shown}" do một lần tạo worktree chưa xong để lại. Chờ một phút rồi thử lại. Vẫn lỗi thì tắt các chương trình git đang chạy và xoá đúng thư mục đó.`;
}

/** Lệnh git trả exit ≠ 0 (hoặc bị kill). */
export class GitCommandError extends Error {
  readonly args: readonly string[];
  readonly result: ProcessResult;
  constructor(args: readonly string[], result: ProcessResult, cwd = '') {
    const what = result.outcome === 'exited' ? `exit ${result.exitCode}` : result.outcome;
    super(`git ${args.slice(0, 3).join(' ')} … thất bại (${what}): ${(result.stderr || result.error || '').trim().slice(0, 500)}${brokenRecord(cwd, result.stderr)}`);
    this.name = 'GitCommandError';
    this.args = args;
    this.result = result;
  }
}

export interface GitClientOptions {
  runner: ProcessRunner;
  /** Đường dẫn tuyệt đối git.exe (đã resolve một lần, không lấy từ cwd). */
  gitPath: string;
  /** Thư mục hook rỗng của app → `core.hooksPath` cho **mọi** lệnh git của engine (F10 R2, L4). */
  emptyHooksDir: string;
  /** `-c` thêm cho mọi lệnh (vd `protocol.file.allow=always` cho submodule cục bộ trong test). */
  extraConfig?: Readonly<Record<string, string>>;
  /** Biến env thêm ngoài allowlist cho **mọi** lệnh (vd `GIT_CONFIG_GLOBAL` trong test). */
  passEnv?: readonly string[];
  /**
   * Biến env thêm chỉ cho lệnh có thể ra mạng ({@link NETWORK_SUBCOMMANDS}): biến xác thực git khi push / fetch
   * (F10 R5). Lệnh cục bộ (status, diff, add, commit…) chạy trên cây agent ghi không nhận các biến này.
   */
  networkPassEnv?: readonly string[];
}

export interface GitRunOptions {
  signal?: AbortSignalLike | undefined;
  timeoutMs?: number;
  /** Exit code được coi là thành công (mặc định chỉ 0). */
  okCodes?: readonly number[];
  maxOutputBytes?: number;
  /** Ghi vào stdin của git rồi đóng (ví dụ `check-ignore --stdin`). */
  stdin?: string;
  /** stdout nhị phân: mỗi byte một ký tự latin1 (mặc định giải mã UTF-8, mất byte của file không phải UTF-8). */
  stdoutEncoding?: 'latin1';
  /** Biến env đặt cho lệnh này (vd `GIT_INDEX_FILE` của index tạm khi `cleanTree` so cây với HEAD). */
  env?: Readonly<Record<string, string>>;
}

export interface GitClient {
  /** Chạy `git <args>` trong `cwd`, ném {@link GitCommandError} nếu exit không thuộc `okCodes`. */
  run(cwd: string, args: readonly string[], opts?: GitRunOptions): Promise<ProcessResult>;
  /** Như `run` nhưng trả stdout đã trim. */
  out(cwd: string, args: readonly string[], opts?: GitRunOptions): Promise<string>;
}

/**
 * Tiền tố cấu hình cho mọi lệnh: không tự gc / maintenance (02 §14.1), hook rỗng (L4), không hỏi gì, không fsmonitor.
 * `-c` truyền xuống process git con (submodule, lfs) qua GIT_CONFIG_PARAMETERS.
 */
export function safetyConfig(emptyHooksDir: string, extra: Readonly<Record<string, string>> = {}): string[] {
  const pairs: Record<string, string> = {
    'gc.auto': '0',
    'maintenance.auto': 'false',
    // Không ghi commit-graph sau fetch / gc: git đi hết lịch sử để ghi, và treo khi lịch sử trong kho hỏng.
    'fetch.writeCommitGraph': 'false',
    'gc.writeCommitGraph': 'false',
    'credential.interactive': 'false',
    ...extra,
    // Hai khoá dưới đứng sau `extra` để cấu hình thêm của engine không đè được.
    'core.hooksPath': emptyHooksDir,
    // Cây do agent ghi có thể mang config chạy chương trình qua fsmonitor; không bao giờ dùng (T-08-04, review #225).
    'core.fsmonitor': 'false',
    // `git replace` (agent chạy được) đổi nội dung mọi lần đọc object: commit bản nhóm đọc ra cây của commit khác, không
    // còn ràng buộc. Engine luôn đọc object thật (review #261 follow-up).
    'core.useReplaceRefs': 'false',
  };
  return Object.entries(pairs).flatMap(([k, v]) => ['-c', `${k}=${v}`]);
}

/**
 * Client ghim vào gitdir tin được (`--git-dir` / `--work-tree`): bỏ qua file `.git` trong cây, vốn agent sửa được
 * (trỏ sang gitdir giả có index / HEAD / config của agent). `gitDir` phải lấy từ lúc engine tạo worktree.
 * `commonDir`: chỉ cho gitdir worktree liên kết (`<common>/worktrees/<tên>`) mà engine tạo → ghim thư mục chung bằng
 * `GIT_COMMON_DIR=<common>`, không để git đọc file `commondir` mà agent sửa được (review local #225). Bên gọi truyền
 * tường minh, không suy từ tên thư mục: gitdir submodule có tên kết thúc `worktrees/<tên>` không phải worktree liên kết
 * (review Duet #225). Git không truyền biến này xuống process git của submodule.
 */
export function pinGit(git: GitClient, workTree: string, gitDir: string, commonDir?: string): GitClient {
  const pre = [`--git-dir=${gitDir}`, `--work-tree=${workTree}`];
  const common = commonDir === undefined ? undefined : { GIT_COMMON_DIR: commonDir };
  const withEnv = (opts: GitRunOptions | undefined): GitRunOptions | undefined =>
    common === undefined ? opts : { ...opts, env: { ...common, ...opts?.env } };
  return {
    run: (cwd, args, opts) => git.run(cwd, [...pre, ...args], withEnv(opts)),
    out: (cwd, args, opts) => git.out(cwd, [...pre, ...args], withEnv(opts)),
  };
}

/**
 * Lệnh git có thể ra mạng: fetch / push / ls-remote trực tiếp; submodule, lfs, worktree add, checkout qua filter LFS
 * tải object. Lệnh khác không cần biến xác thực.
 */
export const NETWORK_SUBCOMMANDS: ReadonlySet<string> = new Set(['fetch', 'push', 'ls-remote', 'pull', 'clone', 'submodule', 'lfs', 'worktree', 'checkout']);

/**
 * Lệnh của engine có thể đổi ref: chạy xong (kể cả lỗi, bị dừng) thì `readOnce` không dùng lại ref đã đọc
 * trước đó. Engine dùng thêm lệnh git nào đổi ref thì phải thêm lệnh đó vào đây, nếu không session có thể nhận commit cũ.
 */
const REF_WRITERS: ReadonlySet<string> = new Set(['fetch', 'push', 'pull', 'commit', 'update-ref', 'worktree', 'checkout', 'branch', 'submodule']);

/** Lệnh con của `git <args>`: đối số đầu không phải option, bỏ qua giá trị của `-c` / `-C` (pinGit dùng dạng `--x=`). */
export function gitSubcommand(args: readonly string[]): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    if (a === '-c' || a === '-C') i++;
    else if (!a.startsWith('-')) return a;
  }
  return undefined;
}

/** App đọc một số câu của git (lỗi, chữ trong file `locked`), nên git luôn viết tiếng Anh dù máy đặt ngôn ngữ nào. */
const GIT_ENV = { LC_MESSAGES: 'C' };

export function createGitClient(o: GitClientOptions): GitClient {
  const prefix = safetyConfig(o.emptyHooksDir, o.extraConfig);
  const envFor = (args: readonly string[]): readonly string[] | undefined => {
    const net = o.networkPassEnv !== undefined && NETWORK_SUBCOMMANDS.has(gitSubcommand(args) ?? '');
    const all = [...(o.passEnv ?? []), ...(net ? (o.networkPassEnv ?? []) : [])];
    return all.length > 0 ? all : undefined;
  };
  const run = async (cwd: string, args: readonly string[], opts: GitRunOptions = {}): Promise<ProcessResult> => {
    const req: BinaryRunRequest = {
      command: o.gitPath,
      args: [...prefix, ...args],
      cwd,
      timeoutMs: opts.timeoutMs ?? viewTimeoutMs() ?? LOCAL_TIMEOUT_MS,
      signal: opts.signal,
      maxOutputBytes: opts.maxOutputBytes,
      ...(opts.stdin !== undefined ? { stdin: opts.stdin } : {}),
      setEnv: { ...GIT_ENV, ...opts.env },
      ...(opts.stdoutEncoding !== undefined ? { stdoutEncoding: opts.stdoutEncoding } : {}),
      passEnv: envFor(args),
    };
    const res = await o.runner.run(req).finally(() => {
      if (REF_WRITERS.has(gitSubcommand(args) ?? '')) refsMoved();
    });
    const ok = opts.okCodes ?? [0];
    if (res.outcome !== 'exited' || res.exitCode === null || !ok.includes(res.exitCode)) throw new GitCommandError(args, res, cwd);
    return res;
  };
  return {
    run,
    out: async (cwd, args, opts) => (await run(cwd, args, opts)).stdout.trim(),
  };
}

/** Trần output cho lệnh liệt kê file: lớn hơn mặc định của runner, vì mất một dòng là bỏ sót một file. */
const LIST_BYTES = 256 * 1024 * 1024;

/** Chạy lệnh liệt kê, trả stdout đủ. Output vẫn quá trần (runner chỉ giữ phần cuối) → lỗi, không dùng danh sách thiếu. */
export async function listAll(git: GitClient, dir: string, args: readonly string[], opts: GitRunOptions): Promise<ProcessResult> {
  const res = await git.run(dir, args, { ...opts, maxOutputBytes: LIST_BYTES });
  if (res.truncated) throw new WorkspaceError('git_failed', `git ${args[0] ?? ''} ở ${dir}: danh sách file quá dài, không kiểm được cây`);
  return res;
}
