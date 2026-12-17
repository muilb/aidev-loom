// Worktree của session (F10 R1, R1d, R1e, R10): đường dẫn trong AIDEV_HOME, LFS bắt buộc khi base dùng filter LFS,
// submodule khi có `.gitmodules`, ghi thời gian tạo và dung lượng. Lệnh ghi vẫn đi qua `Workspace.addWorktree`
// (khoá repo, INV-19; submodule có timeout trong khoá).
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AbortSignalLike, Workspace } from '@aidev/contracts';
import { worktreeGitDir } from './clean.ts';
import { assertFullSha, type GitClient } from './git.ts';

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

/** Commit `sha` có `.gitattributes` (ở bất kỳ thư mục nào) chứa `filter=lfs` (R1e). Tìm bằng `git grep` trên commit. */
export async function lfsRequiredAt(git: GitClient, repo: string, sha: string): Promise<boolean> {
  assertFullSha(sha);
  const r = await git.run(repo, ['grep', '-q', '-E', '(^|[[:space:]])filter=lfs([[:space:]]|$)', sha, '--', ':(glob)**/.gitattributes'], {
    okCodes: [0, 1],
  });
  return r.exitCode === 0;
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

/** Commit `sha` có `.gitmodules` ở gốc. */
export async function hasSubmodulesAt(git: GitClient, repo: string, sha: string): Promise<boolean> {
  assertFullSha(sha);
  const r = await git.run(repo, ['cat-file', '-e', `${sha}:.gitmodules`], { okCodes: [0, 1, 128] });
  return r.exitCode === 0;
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
