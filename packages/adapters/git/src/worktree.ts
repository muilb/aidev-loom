// Worktree của session (F10 R1, R1d, R1e, R10): đường dẫn trong AIDEV_HOME, LFS bắt buộc khi base dùng filter LFS,
// submodule khi có `.gitmodules`, ghi thời gian tạo và dung lượng. Lệnh ghi vẫn đi qua `Workspace.addWorktree`
// (khoá repo, INV-19; submodule có timeout trong khoá).
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AbortSignalLike, Workspace } from '@aidev/contracts';
import { canonicalPath } from '@aidev/adapter-process';
import { worktreeGitDir, type CleanTreeRequest } from './clean.ts';
import { WorkspaceError, assertFullSha, listAll, pinGit, type GitClient } from './git.ts';
import { dirSize } from './dir-usage.ts';
import { clearCreating, markCreating, readCreating, type HalfWorktree } from './creating-mark.ts';
import { cannotReuse, foreignIn, hasBranch, hasForeign, isForgotten, nestedRepoIn, worktreeEntry } from './half-worktree.ts';
import { commitListing } from './head-diff.ts';
import { blobSizes, entryAt, readBlobs } from './proven-objects.ts';
import type { GitWorkspace } from './workspace.ts';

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
  const listing = await commitListing(git, repo, sha);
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

export interface SessionWorktreeRequest {
  repo: string;
  aidevHome: string;
  sessionId: string;
  branch: string;
  startSha: string;
  sparse?: readonly string[];
  /** Không tải submodule và file LFS (R18: code của một PR). */
  noExtras?: boolean;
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
  const lfs = !req.noExtras && (await lfsRequiredAt(git, req.repo, req.startSha));
  if (lfs && !(await lfsAvailable(git, req.repo))) {
    throw new GitConfigError('lfs_missing', 'Commit base dùng Git LFS (filter=lfs trong .gitattributes) nhưng máy chưa có git lfs');
  }
  const submodules = !req.noExtras && (await hasSubmodulesAt(git, req.repo, req.startSha));
  await fs.mkdir(path.dirname(target), { recursive: true });
  // Thư mục có sẵn đồ, hay branch đã có, thì `addWorktree` sẽ từ chối; chúng không phải do lần tạo này nên không đánh dấu.
  const fresh = (await isAbsentOrEmpty(target)) && !(await hasBranch(git, req.repo, req.branch));
  if (fresh) await markCreating({ repo: req.repo, path: target, sessionId: req.sessionId, branch: req.branch, startSha: req.startSha });
  const added = await ws.addWorktree({
    repo: req.repo,
    path: target,
    branch: req.branch,
    startSha: req.startSha,
    submodules,
    ...(req.noExtras ? { skipLfs: true } : {}),
    ...(req.sparse !== undefined ? { sparse: req.sparse } : {}),
    ...(req.signal !== undefined ? { signal: req.signal } : {}),
  }).catch(async (e: unknown) => {
    // Gỡ được cả thư mục, bản ghi và branch thì bỏ dấu; chưa thì giữ để lần chạy lại gỡ nốt.
    if (fresh && (await isAbsentOrEmpty(target)) && (await isForgotten(git, { repo: req.repo, path: target, branch: req.branch }))) await clearCreating(target);
    throw e;
  });
  const gitDir = await worktreeGitDir(git, req.repo, target, req.signal);
  await clearCreating(target);
  let sizeBytes: number | null = null;
  try {
    sizeBytes = await dirSize(target);
  } catch {
    // giữ null
  }
  return { ...added, sizeBytes, lfs, submodules, gitDir };
}

async function isAbsentOrEmpty(dir: string): Promise<boolean> {
  try {
    return (await fs.readdir(dir)).length === 0;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT';
  }
}

export interface AdoptWorktreeRequest {
  repo: string;
  aidevHome: string;
  sessionId: string;
  /** Tên branch chưa có hậu tố (`aidev/<user>/<seq>-<slug>`); branch nhận lại phải là nó hoặc `<nó>-<n>` (R1). */
  branchBase: string;
  startSha: string;
  sparse?: readonly string[];
  /** Không tải submodule và file LFS (R18: code của một PR). */
  noExtras?: boolean;
  signal?: AbortSignalLike;
}

/** `base`, hoặc `<base>-<n>` với n từ 2 (R1). */
function isBranchOf(base: string, branch: string): boolean {
  return branch === base || (branch.startsWith(`${base}-`) && /^([2-9]|[1-9]\d+)$/.test(branch.slice(base.length + 1)));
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
  const refuse = (why: string): WorkspaceError => cannotReuse(target, why);
  const sig = { signal: req.signal };
  const entry = await worktreeEntry(git, req.repo, target, req.signal);
  if (!entry) throw refuse('không phải worktree đã đăng ký của repo');
  const branch = entry.branch?.startsWith('refs/heads/') ? entry.branch.slice('refs/heads/'.length) : null;
  if (branch === null || !isBranchOf(req.branchBase, branch)) {
    throw refuse(`branch ${branch ?? '(detached)'} không phải branch của session (${req.branchBase})`);
  }
  if (entry.head !== req.startSha) throw refuse(`HEAD ${entry.head ?? '?'} khác base đã chốt ${req.startSha}`);
  const gitDir = await worktreeGitDir(git, req.repo, target, req.signal);
  const submodules = !req.noExtras && (await hasSubmodulesAt(git, req.repo, req.startSha));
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
  const lfs = !req.noExtras && (await lfsRequiredAt(git, req.repo, req.startSha));
  return { path: canonicalPath(target), headSha: req.startSha, durationMs: 0, sizeBytes: null, lfs, submodules, gitDir, branch };
}

/**
 * Như `adoptSessionWorktree`, thêm trường hợp engine dừng khi git đang tạo (còn dấu, `half-worktree.ts`): thư mục dở được gỡ
 * và trả `null` để bên gọi tạo mới. Có file lạ, commit mới, hay repo bên trong thì không gỡ gì, lỗi như khi không nhận lại được.
 */
export async function resumeSessionWorktree(
  git: GitClient, ws: Pick<GitWorkspace, 'cleanTree' | 'discardHalfWorktree' | 'dropHalfRecords'>, req: AdoptWorktreeRequest,
): Promise<(SessionWorktree & { branch: string }) | null> {
  const target = sessionWorktreePath(req.aidevHome, req.sessionId);
  const half: HalfWorktree | null = readCreating({ repo: req.repo, path: target, sessionId: req.sessionId, startSha: req.startSha });
  if (half === null || !isBranchOf(req.branchBase, half.branch)) return adoptSessionWorktree(git, ws, req);
  // Mỗi session chỉ do một engine chạy, nên lần tạo của chính nó chắc chắn đã dừng.
  await ws.dropHalfRecords(req.repo, target, req.signal);
  const foreign = await foreignIn(git, half, req.signal);
  if (foreign !== null) throw hasForeign(target, foreign);
  try {
    const adopted = await adoptSessionWorktree(git, ws, req);
    if (adopted !== null) {
      await clearCreating(target);
      return adopted;
    }
  } catch (e) {
    if (req.signal?.aborted || (await nestedRepoIn(target)) !== null) throw e;
  }
  await ws.discardHalfWorktree(half, req.signal);
  await clearCreating(target);
  return null;
}
