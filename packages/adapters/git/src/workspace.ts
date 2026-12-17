// Workspace git tối thiểu cho S6: worktree (sparse, submodule), commit, push đúng checkedSha (+ LFS), cây sạch.
// Chưa phải hành vi F10/F08 đầy đủ (namespace branch, trailer, fetch, PR… ở Phase 2). ADR-006.
import fs from 'node:fs';
import path from 'node:path';
import type { AbortSignalLike, GitWorkspacePort, ProcessResult, PushCheckedRequest, Workspace, WorktreeAddRequest } from '@aidev/contracts';
import { canonicalPath, pathKey } from '@aidev/adapter-process';
import { baseStatus } from './base-status.ts';
import { branchName } from './branch.ts';
import { createBaseResolver } from './fetch.ts';
import { commitSession, type SessionCommitRequest } from './commit.ts';
import { GitCommandError, NETWORK_TIMEOUT_MS, WorkspaceError, type GitClient, type GitRunOptions } from './git.ts';
import { RepoMutex, isGitLockError, withLockRetry } from './lock.ts';
import { assertCommitSafe, cleanTree, worktreeGitDir, type CleanTreeRequest } from './clean.ts';
import { captureGitConfig, enforceGitConfig, type CaptureGitConfigOptions, type EnforceGitConfigRequest, type GitConfigSnapshot } from './config-guard.ts';

export interface GitWorkspaceOptions {
  git: GitClient;
  /** Dùng chung trong engine cho mọi repo (INV-19). */
  mutex?: RepoMutex;
  /** Mặc định 02 §14.1 (1/2/4 s); test truyền nhỏ hơn. */
  lockRetryDelaysMs?: readonly number[];
  /** Event `repo_lock_wait` (chờ khoá > 60 s). */
  onLockWait?: (repoKey: string, waitedMs: number) => void;
  onLockRetry?: (attempt: number) => void;
  /** Đồng hồ (ms) cho `fetchedAt` và cửa sổ gộp fetch 60 s; mặc định `Date.now`. */
  now?: () => number;
}

const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

/** Phần của `GitWorkspacePort` (F10) đã cài; thêm dần theo T-10-02 … T-10-06. */
export interface GitWorkspace extends Workspace, Pick<GitWorkspacePort, 'branchName' | 'resolveBase' | 'commit' | 'baseStatus'> {
  /** Khoá mutex của repo chứa `dir` (đường dẫn chuẩn của `.git` chung, chữ thường). */
  repoKey(dir: string): Promise<string>;
  /** Như contract, kèm `gitDir`: gitdir của worktree đọc từ repo chính lúc tạo; bên gọi giữ để ghim các lệnh sau. */
  addWorktree(req: WorktreeAddRequest): Promise<{ path: string; headSha: string; durationMs: number; gitDir: string }>;
  /** Cần `gitDir` từ `addWorktree`; thiếu → `dirty_tree` (không tin file `.git` trong cây). */
  cleanTree(req: CleanTreeRequest): Promise<void>;
  /**
   * Như contract, kèm `gitDir` (từ `addWorktree`): trước `add -A`, và lại sau `add -A` trước `commit`, kiểm submodule (và
   * gốc, khi có `gitDir`) như `cleanTree`; cây không tin được → `dirty_tree`, không commit (`assertCommitSafe`).
   */
  commitAll(req: { worktree: string; message: string; gitDir?: string; signal?: AbortSignalLike }): Promise<{ sha: string | null }>;
  /** Như contract, kèm `gitDir`; kiểm trước và sau `add -A` như `commitAll`. */
  commit(req: SessionCommitRequest): Promise<{ sha: string | null }>;
  /** Chụp khoá cấu hình git nguy hiểm ngay trước mỗi bước agent (xem `config-guard.ts`). */
  captureConfig(req: CaptureGitConfigOptions): Promise<GitConfigSnapshot>;
  /** Sau mỗi bước agent: `commondir` sai hay khoá nguy hiểm bị đổi → khôi phục (config repo) rồi ném `GitConfigChangedError`. */
  enforceConfig(req: EnforceGitConfigRequest): Promise<void>;
}

export function createGitWorkspace(o: GitWorkspaceOptions): GitWorkspace {
  const { git } = o;
  const mutex = o.mutex ?? new RepoMutex();
  const delays = o.lockRetryDelaysMs;

  const repoKey = async (dir: string): Promise<string> => {
    const common = await git.out(dir, ['rev-parse', '--git-common-dir']);
    return pathKey(path.resolve(dir, common));
  };
  /** Nhóm lệnh ghi vào phần dùng chung của repo: giữ mutex của repo suốt nhóm (INV-19). */
  const locked = async <T>(dir: string, signal: AbortSignalLike | undefined, fn: () => Promise<T>): Promise<T> => {
    const key = await repoKey(dir);
    return mutex.run(key, fn, { signal, onWait: (ms) => o.onLockWait?.(key, ms) });
  };
  /** Một lệnh ghi: thử lại riêng lệnh đó khi gặp `.lock` của process ngoài (không lặp lại cả nhóm). */
  const write = (cwd: string, args: readonly string[], opts: GitRunOptions = {}): Promise<ProcessResult> =>
    withLockRetry(() => git.run(cwd, args, opts), delays, opts.signal, o.onLockRetry);
  const fetchCtx = { git, repoKey, locked, write, now: o.now ?? Date.now };
  const bases = createBaseResolver(fetchCtx);

  return {
    repoKey,
    async addWorktree(req: WorktreeAddRequest) {
      const started = Date.now();
      const sig = { signal: req.signal };
      if (!SHA.test(req.startSha)) throw new WorkspaceError('git_failed', `startSha không phải sha đầy đủ: ${req.startSha}`);
      await git.run(req.repo, ['check-ref-format', `refs/heads/${req.branch}`]);
      const sparse = req.sparse !== undefined && req.sparse.length > 0;
      await locked(req.repo, req.signal, async () => {
        // Ghi nhận trước để khi một bước sau lỗi chỉ dọn những gì lần gọi này tạo ra (không đụng branch / thư mục có sẵn).
        const branchExisted = (await git.run(req.repo, ['rev-parse', '--verify', '-q', `refs/heads/${req.branch}`], { okCodes: [0, 1] })).exitCode === 0;
        // Thư mục rỗng có sẵn (vd. lần trước chết giữa `worktree add`) không tính: git vẫn tạo worktree vào đó, nên mọi thứ
        // trong đó là do lần gọi này tạo và phải dọn, nếu không lần gọi lại sẽ mãi báo "already exists".
        const pathExisted = fs.existsSync(req.path) && !isEmptyDir(req.path);
        try {
          const noCheckout = sparse ? ['--no-checkout'] : [];
          await write(req.repo, ['worktree', 'add', ...noCheckout, '-b', req.branch, req.path, req.startSha], sig);
          if (sparse) {
            // Ghi config.worktree + bật extensions.worktreeConfig ở config chung → vẫn trong khoá.
            await write(req.path, ['sparse-checkout', 'set', '--cone', '--', ...(req.sparse ?? [])], sig);
            await write(req.path, ['checkout', '-q', req.branch], sig);
          }
          if (req.submodules) {
            await write(req.path, ['submodule', 'update', '--init', '--recursive'], { ...sig, timeoutMs: NETWORK_TIMEOUT_MS });
          }
        } catch (e) {
          await undoWorktree(write, req, { branchExisted, pathExisted });
          throw e;
        }
      });
      const headSha = await git.out(req.path, ['rev-parse', 'HEAD'], sig);
      const gitDir = await worktreeGitDir(git, req.repo, req.path, req.signal);
      return { path: canonicalPath(req.path), headSha, durationMs: Date.now() - started, gitDir };
    },

    async commitAll(req) {
      const sig = { signal: req.signal };
      return locked(req.worktree, req.signal, async () => {
        await assertCommitSafe(git, req.worktree, req.gitDir, req.signal);
        await write(req.worktree, ['add', '-A'], sig);
        // `add -A` có thể đã thêm gitlink mới (repo lồng agent tạo, gitlink agent gỡ khỏi index): kiểm lại trước `commit`.
        await assertCommitSafe(git, req.worktree, req.gitDir, req.signal);
        const diff = await git.run(req.worktree, ['diff', '--cached', '--quiet'], { ...sig, okCodes: [0, 1] });
        if (diff.exitCode === 0) return { sha: null };
        await write(req.worktree, ['commit', '-q', '--no-verify', '--no-gpg-sign', '-m', req.message], sig);
        return { sha: await git.out(req.worktree, ['rev-parse', 'HEAD'], sig) };
      });
    },

    pushChecked: (req) => pushChecked({ git, locked, write }, req),
    cleanTree: (req) => cleanTree(git, req),
    captureConfig: (req) => captureGitConfig(git, req),
    enforceConfig: (req) => enforceGitConfig(git, req),
    headSha: (worktree) => git.out(worktree, ['rev-parse', 'HEAD']),
    branchName: (req) => branchName(git, req),
    resolveBase: (req) => bases.resolveBase(req),
    commit: (req) => commitSession({ git, locked, write }, req),
    baseStatus: (req) => baseStatus(fetchCtx, bases, req),
  };
}

/**
 * Một bước của `addWorktree` lỗi (submodule hết giờ, checkout sparse…): gỡ worktree và branch mà lần gọi này vừa tạo,
 * để gọi lại cùng tham số không gặp "branch đã tồn tại". Không truyền `signal` (session huỷ vẫn phải dọn xong);
 * lỗi khi dọn bị bỏ qua, lỗi gốc được ném tiếp.
 */
function isEmptyDir(dir: string): boolean {
  try {
    return fs.statSync(dir).isDirectory() && fs.readdirSync(dir).length === 0;
  } catch {
    return false;
  }
}

async function undoWorktree(
  write: (cwd: string, args: readonly string[], opts?: GitRunOptions) => Promise<ProcessResult>,
  req: WorktreeAddRequest,
  had: { branchExisted: boolean; pathExisted: boolean },
): Promise<void> {
  const quiet = async (fn: () => Promise<unknown>): Promise<void> => {
    try {
      await fn();
    } catch {
      // dọn tiếp bước sau
    }
  };
  if (!had.pathExisted) {
    await quiet(() => write(req.repo, ['worktree', 'remove', '--force', '--force', req.path], { okCodes: [0, 128] }));
    // Process git bị dừng giữa `worktree add` có thể để lại thư mục chưa đăng ký; thư mục này do lần gọi này tạo.
    if (fs.existsSync(req.path)) await quiet(() => fs.promises.rm(req.path, { recursive: true, force: true }));
    await quiet(() => write(req.repo, ['worktree', 'prune']));
  }
  // Chỉ xoá khi branch còn đúng ở `startSha` (vừa được `worktree add -b` tạo), không xoá ref có sẵn mà `rev-parse` đọc lỗi.
  if (!had.branchExisted) await quiet(() => write(req.repo, ['update-ref', '-d', `refs/heads/${req.branch}`, req.startSha]));
}

async function guard<T>(reason: 'lfs_push_failed' | 'push_rejected', fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof GitCommandError && !isGitLockError(e)) throw new WorkspaceError(reason, e.message);
    throw e;
  }
}

interface Ctx {
  git: GitClient;
  locked: <T>(dir: string, signal: AbortSignalLike | undefined, fn: () => Promise<T>) => Promise<T>;
  write: (cwd: string, args: readonly string[], opts?: GitRunOptions) => Promise<ProcessResult>;
}

async function pushChecked(c: Ctx, req: PushCheckedRequest): Promise<{ pushedSha: string }> {
  const { git, locked, write } = c;
  const sig = { signal: req.signal, timeoutMs: NETWORK_TIMEOUT_MS };
  if (!SHA.test(req.checkedSha)) throw new WorkspaceError('head_mismatch', `checkedSha không hợp lệ: ${req.checkedSha}`);
  await git.run(req.worktree, ['check-ref-format', `refs/heads/${req.branch}`]);
  const head = await git.out(req.worktree, ['rev-parse', 'HEAD']);
  if (head !== req.checkedSha) {
    throw new WorkspaceError('head_mismatch', `HEAD ${head} khác checkedSha ${req.checkedSha} (INV-06) — không push`);
  }
  await locked(req.worktree, req.signal, async () => {
    // LFS TRƯỚC ref: hook pre-push của LFS không chạy (core.hooksPath rỗng). Đẩy ref trước thì remote-tracking
    // ref đã chứa commit → `git lfs push` coi object là "đã có" và im lặng bỏ qua (đo ở S6).
    if (req.lfs) await guard('lfs_push_failed', () => write(req.worktree, ['lfs', 'push', req.remote, req.checkedSha], sig));
    // Refspec tường minh sha:ref, không `+` (không bao giờ force), không hook.
    const refspec = `${req.checkedSha}:refs/heads/${req.branch}`;
    await guard('push_rejected', () => write(req.worktree, ['push', '--no-verify', '--porcelain', '--recurse-submodules=no', req.remote, refspec], sig));
  });
  const remote = await git.out(req.worktree, ['ls-remote', req.remote, `refs/heads/${req.branch}`], sig);
  const remoteSha = remote.split(/\s+/)[0] ?? '';
  if (remoteSha !== req.checkedSha) {
    throw new WorkspaceError('remote_mismatch', `Remote ref ${remoteSha || '(không có)'} khác ${req.checkedSha} sau khi push`);
  }
  return { pushedSha: req.checkedSha };
}
