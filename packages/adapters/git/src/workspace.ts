// Workspace git tối thiểu cho S6: worktree (sparse, submodule), commit, push đúng checkedSha (+ LFS), cây sạch.
// Chưa phải hành vi F10/F08 đầy đủ (namespace branch, trailer, fetch, PR… ở Phase 2). ADR-006.
import fs from 'node:fs';
import path from 'node:path';
import type { AbortSignalLike, GitWorkspacePort, ProcessResult, Workspace, WorktreeAddRequest } from '@aidev/contracts';
import { canonicalPath, pathKey } from '@aidev/adapter-process';
import { baseStatus } from './base-status.ts';
import { branchName } from './branch.ts';
import { createBaseResolver } from './fetch.ts';
import { commitSession, type SessionCommitRequest } from './commit.ts';
import type { GhClient } from './gh.ts';
import { NETWORK_TIMEOUT_MS, WorkspaceError, type GitClient, type GitRunOptions } from './git.ts';
import { RepoMutex, withLockRetry } from './lock.ts';
import { dropHalfRecords, type HalfRecord, type HalfWorktree } from './creating-mark.ts';
import { discardHalfWorktree, removeHalfWorktree, type RemoveHalfResult } from './half-worktree.ts';
import { createPr, type CreatePrRequest, type CreatePrResult } from './pr.ts';
import { type PrBodyPort, prBodyPort } from './pr-body.ts';
import { pushContinued, type PushContinuedRequest } from './pr-continue.ts';
import { type PrHeadRequest, type PrHeadResult, dropPrHeads, fetchPrHead } from './pr-head.ts';
import { type PrWatchRequest, type PrWatchResult, watchPr } from './pr-watch.ts';
import { readOnce } from './ref-view.ts';
import { pushChecked, pushCommit, type PushCommitRequest, type PushCtx } from './push.ts';
import { type BranchAt, type TreeCommitRequest, commitFiles, createBranchAt, dropUnusedBranch } from './tree-commit.ts';
import { assertCommitSafe, cleanTree, worktreeGitDir, type CleanTreeRequest } from './clean.ts';
import { deleteRemoteBranches, listRemoteBranches, removeWorktree } from './cleanup.ts';
import { captureGitConfig, enforceGitConfig, type CaptureGitConfigOptions, type EnforceGitConfigRequest, type GitConfigEnforceResult, type GitConfigSnapshot } from './config-guard.ts';

export interface GitWorkspaceOptions {
  git: GitClient;
  /** `gh` đã resolve tuyệt đối (R6); vắng → `createPr` dùng link compare. */
  gh?: GhClient;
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

/** Phần của `GitWorkspacePort` (F10) đã cài; thêm dần theo T-10-02 … T-10-13. */
export interface GitWorkspace
  extends Workspace,
    Pick<
      GitWorkspacePort,
      'branchName' | 'resolveBase' | 'commit' | 'baseStatus' | 'createPr' | 'removeWorktree' | 'listRemoteBranches' | 'deleteRemoteBranches'
    > {
  /** Khoá mutex của repo chứa `dir` (đường dẫn chuẩn của `.git` chung, chữ thường). */
  repoKey(dir: string): Promise<string>;
  /** Như contract, kèm `gitDir`: gitdir của worktree đọc từ repo chính lúc tạo; bên gọi giữ để ghim các lệnh sau. */
  addWorktree(req: WorktreeAddRequest): Promise<{ path: string; headSha: string; durationMs: number; gitDir: string }>;
  /** Đẩy tiếp vào PR đang review (R8b); PR đã đóng, branch đã đổi, không đọc được PR → ném lỗi, không đẩy. */
  pushContinued(req: PushContinuedRequest): Promise<void>;
  /** Mô tả PR trên GitHub (R8b, T-10-43). */
  readonly prText: PrBodyPort;
  /** Như contract, kèm khối `pr` của project, cách đã dùng (`via`) và lý do không ra PR. */
  createPr(req: CreatePrRequest): Promise<CreatePrResult>;
  /** Đọc góp ý và commit không do app đẩy của một PR (F10 R8b, R11); lỗi thì trả về, không ném. */
  watchPr(req: PrWatchRequest): Promise<PrWatchResult>;
  /** Tải commit của một PR về và giữ lại (R18). */
  fetchPrHead(req: PrHeadRequest): Promise<PrHeadResult>;
  /** Bỏ ref của các PR ngoài `keep`. */
  dropPrHeads(req: { repo: string; keep: ReadonlySet<string>; signal?: AbortSignalLike }): Promise<void>;
  /** Lấy khoá repo một lần, chỉ để gỡ bản ghi worktree tạo dở, để các lệnh `git worktree` sau đó chạy được. `own`: worktree không còn ai tạo. Trả bản ghi hỏng còn lại. */
  dropHalfRecords(repo: string, own?: string, signal?: AbortSignalLike): Promise<HalfRecord[]>;
  /** Gỡ worktree mà một lần tạo trước bỏ dở (`resumeSessionWorktree` đã kiểm). */
  discardHalfWorktree(half: HalfWorktree, signal?: AbortSignalLike): Promise<void>;
  /** Người dùng dọn worktree tạo dở (F10 R9); `idle` = session không đang chạy. */
  removeHalfWorktree(half: HalfWorktree, idle: () => boolean, signal?: AbortSignalLike): Promise<RemoveHalfResult>;
  /** Cần `gitDir` từ `addWorktree`; thiếu → `dirty_tree` (không tin file `.git` trong cây). */
  cleanTree(req: CleanTreeRequest): Promise<void>;
  /**
   * Như contract, kèm `gitDir` (từ `addWorktree`): trước `add -A`, và lại sau `add -A` trước `commit`, kiểm submodule (và
   * gốc, khi có `gitDir`) như `cleanTree`; cây không tin được → `dirty_tree`, không commit (`assertCommitSafe`).
   */
  commitAll(req: { worktree: string; message: string; gitDir?: string; signal?: AbortSignalLike }): Promise<{ sha: string | null }>;
  /** Như contract, kèm `gitDir`; kiểm trước và sau `add -A` như `commitAll`. */
  commit(req: SessionCommitRequest): Promise<{ sha: string | null }>;
  /** Commit dựng thẳng trong kho git, không qua worktree (F15 R39); chưa branch nào trỏ tới. */
  commitFiles(req: TreeCommitRequest): Promise<string>;
  /** Branch mới ở đúng commit `sha`; đã có branch cùng tên → lỗi. */
  createBranchAt(req: BranchAt): Promise<void>;
  /** Xoá branch ở đúng commit `sha` khi chưa ai dùng; không chắc thì giữ và trả false. */
  dropUnusedBranch(req: BranchAt): Promise<boolean>;
  pushCommit(req: PushCommitRequest): Promise<void>;
  /** Chụp khoá cấu hình git nguy hiểm ngay trước mỗi bước agent (xem `config-guard.ts`). */
  captureConfig(req: CaptureGitConfigOptions): Promise<GitConfigSnapshot>;
  /** Sau mỗi bước agent: `commondir` sai hay khoá nguy hiểm bị đổi → khôi phục (config repo), trả từng thay đổi (rỗng = không đổi). */
  enforceConfig(req: EnforceGitConfigRequest): Promise<GitConfigEnforceResult>;
}

/** Đẩy đúng commit đã kiểm, và commit dựng thẳng trong kho, không worktree (F15 R39). */
const checkedCommits = (c: PushCtx): Pick<GitWorkspace, 'pushChecked' | 'commitFiles' | 'createBranchAt' | 'dropUnusedBranch' | 'pushCommit'> => ({
  pushChecked: (req) => pushChecked(c, req),
  commitFiles: (req) => commitFiles(c, req),
  createBranchAt: (req) => createBranchAt(c, req),
  dropUnusedBranch: (req) => dropUnusedBranch(c, req),
  pushCommit: (req) => pushCommit(c, req),
});

export function createGitWorkspace(o: GitWorkspaceOptions): GitWorkspace {
  const { git } = o;
  const mutex = o.mutex ?? new RepoMutex();
  const delays = o.lockRetryDelaysMs;

  const commonDir = async (dir: string): Promise<string> =>
    path.resolve(dir, await readOnce(git, `common\0${dir}`, () => git.out(dir, ['rev-parse', '--git-common-dir'])));
  const repoKey = async (dir: string): Promise<string> => pathKey(await commonDir(dir));
  /** Nhóm lệnh ghi vào phần dùng chung của repo: giữ mutex của repo suốt nhóm (INV-19). Tới lượt thì gỡ bản ghi worktree tạo dở trước (T-10-49). */
  const locked = async <T>(dir: string, signal: AbortSignalLike | undefined, fn: () => Promise<T>): Promise<T> => {
    const common = await commonDir(dir);
    const key = pathKey(common);
    return mutex.run(key, () => (dropHalfRecords(common), fn()), { signal, onWait: (ms) => o.onLockWait?.(key, ms) });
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
      const checkout = req.skipLfs ? { ...sig, env: { GIT_LFS_SKIP_SMUDGE: '1' } } : sig;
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
          await write(req.repo, ['worktree', 'add', ...noCheckout, '-b', req.branch, req.path, req.startSha], checkout);
          if (sparse) {
            // Ghi config.worktree + bật extensions.worktreeConfig ở config chung → vẫn trong khoá.
            await write(req.path, ['sparse-checkout', 'set', '--cone', '--', ...(req.sparse ?? [])], checkout);
            await write(req.path, ['checkout', '-q', req.branch], checkout);
          }
          if (req.submodules) {
            await write(req.path, ['submodule', 'update', '--init', '--recursive'], { ...sig, timeoutMs: NETWORK_TIMEOUT_MS });
          }
        } catch (e) {
          await undoWorktree(write, req, { branchExisted, pathExisted, common: await commonDir(req.repo) });
          throw e;
        }
      });
      const headSha = await git.out(req.path, ['rev-parse', 'HEAD'], sig);
      const gitDir = await worktreeGitDir(git, req.repo, req.path, req.signal);
      return { path: canonicalPath(req.path), headSha, durationMs: Date.now() - started, gitDir };
    },

    fetchPrHead: (req) => fetchPrHead(fetchCtx, req),
    dropPrHeads: (req) => dropPrHeads(fetchCtx, req),
    dropHalfRecords: (repo, own, signal) => locked(repo, signal, async () => dropHalfRecords(await commonDir(repo), own)),
    discardHalfWorktree: (half, signal) => discardHalfWorktree(fetchCtx, half, signal),
    removeHalfWorktree: (half, idle, signal) => removeHalfWorktree(fetchCtx, half, idle, signal),
    commitAll: (req) => commitAll(fetchCtx, req),
    ...checkedCommits(fetchCtx),
    pushContinued: (req) => pushContinued(fetchCtx, o.gh, req),
    prText: prBodyPort(o.gh),
    cleanTree: (req) => cleanTree(git, req),
    captureConfig: (req) => captureGitConfig(git, req),
    enforceConfig: (req) => enforceGitConfig(git, req),
    headSha: (worktree) => git.out(worktree, ['rev-parse', 'HEAD']),
    branchName: (req) => branchName(git, req),
    resolveBase: (req) => bases.resolveBase(req),
    commit: (req) => commitSession(fetchCtx, req),
    baseStatus: (req) => baseStatus(fetchCtx, bases, req),
    createPr: (req) => createPr(git, o.gh, req),
    watchPr: (req) => watchPr(fetchCtx, o.gh, req),
    removeWorktree: (req) => removeWorktree(fetchCtx, req),
    listRemoteBranches: (req) => listRemoteBranches(fetchCtx, o.gh, req),
    deleteRemoteBranches: (req) => deleteRemoteBranches(fetchCtx, req),
  };
}

async function commitAll(
  c: PushCtx,
  req: { worktree: string; message: string; gitDir?: string; signal?: AbortSignalLike },
): Promise<{ sha: string | null }> {
  const { git, locked, write } = c;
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
  had: { branchExisted: boolean; pathExisted: boolean; common: string },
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
    // Bản ghi ghi dở làm lệnh trên lỗi, và mọi lệnh sau của repo cũng vậy.
    dropHalfRecords(had.common, req.path);
    // Process git bị dừng giữa `worktree add` có thể để lại thư mục chưa đăng ký; thư mục này do lần gọi này tạo.
    if (fs.existsSync(req.path)) await quiet(() => fs.promises.rm(req.path, { recursive: true, force: true }));
    await quiet(() => write(req.repo, ['worktree', 'prune']));
  }
  // Chỉ xoá khi branch còn đúng ở `startSha` (vừa được `worktree add -b` tạo), không xoá ref có sẵn mà `rev-parse` đọc lỗi.
  if (!had.branchExisted) await quiet(() => write(req.repo, ['update-ref', '-d', `refs/heads/${req.branch}`, req.startSha]));
}
