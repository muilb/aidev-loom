// Worktree của session (F10 R1, R1d, R1e, R10): đường dẫn trong AIDEV_HOME, LFS bắt buộc khi base dùng filter LFS,
// submodule khi có `.gitmodules`, ghi thời gian tạo và dung lượng. Lệnh ghi vẫn đi qua `Workspace.addWorktree`
// (khoá repo, INV-19; submodule có timeout trong khoá).
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AbortSignalLike, Workspace } from '@aidev/contracts';
import { canonicalPath, pathKey } from '@aidev/adapter-process';
import { worktreeGitDir, type CleanTreeRequest } from './clean.ts';
import { WorkspaceError, assertFullSha, listAll, pinGit, type GitClient } from './git.ts';
import { provenHeadTree } from './head-diff.ts';
import { RepoObjectError, blobSizes, entryAt, provenCommit, readBlobs } from './proven-objects.ts';

const SESSION_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Lỗi cấu hình khi tạo session (`config_error`), khác lỗi workspace lúc chạy. */
export class GitConfigError extends Error {
  readonly code = 'config_error';
  readonly reason: 'lfs_missing' | 'invalid_session_id';
  constructor(reason: GitConfigError['reason'], message: string) {
    super(message);
    this.name = 'GitConfigError';
    this.reason = reason;
  }
}

/** `<AIDEV_HOME>/worktrees/<sessionId>` (R1). */
export function sessionWorktreePath(aidevHome: string, sessionId: string): string {
  if (!SESSION_ID.test(sessionId)) throw new GitConfigError('invalid_session_id', `sessionId không hợp lệ cho thư mục worktree: ${sessionId}`);
  return path.join(aidevHome, 'worktrees', sessionId);
}

/** Trần tổng cỡ các `.gitattributes` của một commit. */
const ATTRIBUTES_BYTES = 64 * 1024 * 1024;

/**
 * Commit `sha` có `.gitattributes` (ở bất kỳ thư mục nào) chứa `filter=lfs` (R1e). Mọi object đọc đều kiểm mã băm; kho thiếu
 * hay hỏng object → `RepoObjectError`, không coi như không dùng LFS.
 */
export async function lfsRequiredAt(git: GitClient, repo: string, sha: string): Promise<boolean> {
  const { tree } = await provenCommit(git, repo, sha);
  const listing = await provenHeadTree(git, repo, tree, undefined, sha);
  if (listing === null) throw new RepoObjectError(repo, `không đọc được cây của commit ${sha}`);
  const oids = [...new Set([...listing.files.matchAll(/(?<![^\0])100\d{3} blob ([0-9a-f]+)\t(?:[^\0]*\/)?\.gitattributes\0/g)].map((m) => m[1] ?? ''))];
  const bytes = (await blobSizes(git, repo, oids)).reduce((n, b) => n + b, 0);
  if (bytes > ATTRIBUTES_BYTES) throw new WorkspaceError('git_failed', `Các file .gitattributes ở commit ${sha} quá lớn (${bytes} byte)`);
  return (await readBlobs(git, repo, oids, bytes)).some((text) => /(?:^|[ \t\r\v\f])filter=lfs(?:[ \t\r\v\f]|$)/m.test(text));
}

/** `git lfs` có chạy được không. */
export async function lfsAvailable(git: GitClient, repo: string): Promise<boolean> {
  try {
    const r = await git.run(repo, ['lfs', 'version'], { okCodes: [0, 1, 128] });
    return r.exitCode === 0;
  } catch {
    return false;
  }
}

/** Commit `sha` có `.gitmodules` ở gốc; không đọc được commit → ném. */
export async function hasSubmodulesAt(git: GitClient, repo: string, sha: string): Promise<boolean> {
  return (await entryAt(git, repo, sha, '.gitmodules')) !== null;
}

/** Tổng byte các file dưới `dir` (không theo symlink / junction). */
export async function dirSize(dir: string): Promise<number> {
  let total = 0;
  const stack = [dir];
  while (stack.length > 0) {
    const cur = stack.pop() as string;
    for (const e of await fs.readdir(cur, { withFileTypes: true })) {
      const p = path.join(cur, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.isFile()) total += (await fs.lstat(p)).size;
    }
  }
  return total;
}

export interface SessionWorktreeRequest {
  repo: string;
  aidevHome: string;
  sessionId: string;
  branch: string;
  startSha: string;
  sparse?: readonly string[];
  signal?: AbortSignalLike;
}

export interface SessionWorktree {
  /** Đường dẫn đã chuẩn hoá bằng `realpath.native` (R10). */
  path: string;
  headSha: string;
  /** Thời gian tạo worktree (R1d, hiện ở F12). */
  durationMs: number;
  /** null khi không đo được (vd. `EPERM` khi đọc thư mục); việc đo không làm hỏng việc tạo. */
  sizeBytes: number | null;
  lfs: boolean;
  submodules: boolean;
  /** Gitdir của worktree, đọc từ repo chính lúc tạo: giữ để ghim lệnh git sau này (`cleanTree`, `pinGit`). */
  gitDir: string;
}

/**
 * Kiểm sha và LFS trước (thiếu `git lfs` → `GitConfigError lfs_missing`, chưa tạo gì), rồi tạo worktree và đo dung lượng.
 * Một bước tạo lỗi → `addWorktree` đã gỡ worktree và branch vừa tạo, gọi lại cùng tham số được.
 */
export async function createSessionWorktree(git: GitClient, ws: Workspace, req: SessionWorktreeRequest): Promise<SessionWorktree> {
  const target = sessionWorktreePath(req.aidevHome, req.sessionId);
  assertFullSha(req.startSha, 'startSha');
  const lfs = await lfsRequiredAt(git, req.repo, req.startSha);
  if (lfs && !(await lfsAvailable(git, req.repo))) {
    throw new GitConfigError('lfs_missing', 'Commit base dùng Git LFS (filter=lfs trong .gitattributes) nhưng máy chưa có git lfs');
  }
  const submodules = await hasSubmodulesAt(git, req.repo, req.startSha);
  await fs.mkdir(path.dirname(target), { recursive: true });
  const added = await ws.addWorktree({
    repo: req.repo,
    path: target,
    branch: req.branch,
    startSha: req.startSha,
    submodules,
    ...(req.sparse !== undefined ? { sparse: req.sparse } : {}),
    ...(req.signal !== undefined ? { signal: req.signal } : {}),
  });
  const gitDir = await worktreeGitDir(git, req.repo, target, req.signal);
  let sizeBytes: number | null = null;
  try {
    sizeBytes = await dirSize(target);
  } catch {
    // giữ null
  }
  return { ...added, sizeBytes, lfs, submodules, gitDir };
}

export interface AdoptWorktreeRequest {
  repo: string;
  aidevHome: string;
  sessionId: string;
  /** Tên branch chưa có hậu tố (`aidev/<user>/<seq>-<slug>`); branch nhận lại phải là nó hoặc `<nó>-<n>` (R1). */
  branchBase: string;
  startSha: string;
  sparse?: readonly string[];
  signal?: AbortSignalLike;
}

/**
 * Engine dừng sau khi tạo worktree mà trước khi lõi ghi `workspace_json` (T-10-08): thư mục `<AIDEV_HOME>/worktrees/<id>`
 * còn, tạo lại sẽ lỗi. Thư mục không có / rỗng → `null` (bên gọi tạo mới). Có → chỉ nhận lại khi kiểm kỹ đều khớp: là
 * worktree đã đăng ký của `repo`, ở branch `branchBase` (hoặc có hậu tố `-<n>`), HEAD đúng `startSha` (chưa có bước agent
 * nào chạy), gitdir trỏ ngược đúng thư mục, cây sạch so với HEAD (`cleanTree`, kể cả sparse), submodule đã khởi tạo đủ.
 * Không khớp → `WorkspaceError` nói rõ lý do và cách gỡ; không tạo trùng, không tự xoá.
 */
export async function adoptSessionWorktree(
  git: GitClient, ws: { cleanTree(req: CleanTreeRequest): Promise<void> }, req: AdoptWorktreeRequest,
): Promise<(SessionWorktree & { branch: string }) | null> {
  const target = sessionWorktreePath(req.aidevHome, req.sessionId);
  assertFullSha(req.startSha, 'startSha');
  let names: string[];
  try {
    names = await fs.readdir(target);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
  if (names.length === 0) return null;
  const refuse = (why: string): WorkspaceError =>
    new WorkspaceError('git_failed', `Thư mục worktree ${target} đã có (lần chạy trước dừng giữa chừng) nhưng không nhận lại được: ${why}. Gỡ nó (git worktree remove --force) rồi chạy lại.`);
  const sig = { signal: req.signal };
  const keys = new Set([pathKey(target), pathKey(canonicalPath(target))]);
  const out = (await git.run(req.repo, ['worktree', 'list', '--porcelain', '-z'], sig)).stdout;
  let entry: { path: string; head?: string; branch?: string } | undefined;
  let cur: { path: string; head?: string; branch?: string } | undefined;
  for (const f of out.split('\0')) {
    if (f.startsWith('worktree ')) cur = { path: f.slice('worktree '.length) };
    else if (cur && f.startsWith('HEAD ')) cur.head = f.slice('HEAD '.length);
    else if (cur && f.startsWith('branch ')) cur.branch = f.slice('branch '.length);
    if (cur && keys.has(pathKey(cur.path))) entry = cur;
  }
  if (!entry) throw refuse('không phải worktree đã đăng ký của repo');
  const branch = entry.branch?.startsWith('refs/heads/') ? entry.branch.slice('refs/heads/'.length) : null;
  const suffix = branch !== null && branch.startsWith(`${req.branchBase}-`) ? branch.slice(req.branchBase.length + 1) : null;
  if (branch === null || (branch !== req.branchBase && !(suffix !== null && /^[1-9]\d*$/.test(suffix) && Number(suffix) >= 2))) {
    throw refuse(`branch ${branch ?? '(detached)'} không phải branch của session (${req.branchBase})`);
  }
  if (entry.head !== req.startSha) throw refuse(`HEAD ${entry.head ?? '?'} khác base đã chốt ${req.startSha}`);
  const gitDir = await worktreeGitDir(git, req.repo, target, req.signal);
  const submodules = await hasSubmodulesAt(git, req.repo, req.startSha);
  try {
    await ws.cleanTree({ worktree: target, gitDir, keepDirs: [], ...(req.sparse ? { sparse: req.sparse } : {}), ...sig });
    if (submodules) {
      // stdout nguyên (không `out`): khoảng trắng đầu dòng là dấu "đúng commit", `out` cắt mất ở dòng đầu.
      const { stdout } = await listAll(pinGit(git, target, gitDir, path.dirname(path.dirname(gitDir))), target, ['submodule', 'status', '--recursive'], sig);
      const bad = stdout.split('\n').filter((l) => l !== '' && !l.startsWith(' '));
      if (bad.length > 0) throw new Error(`submodule chưa khởi tạo / lệch commit: ${bad.slice(0, 5).join('; ')}`);
    }
  } catch (e) {
    throw refuse(e instanceof Error ? e.message.slice(0, 1000) : String(e));
  }
  const lfs = await lfsRequiredAt(git, req.repo, req.startSha);
  return { path: canonicalPath(target), headSha: req.startSha, durationMs: 0, sizeBytes: null, lfs, submodules, gitDir, branch };
}
