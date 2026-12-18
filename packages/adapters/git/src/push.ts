// Push đúng sha đã kiểm (F10 R5, R7; INV-06): chỉ `refs/heads/aidev/<user>/…` của chính dev, không bao giờ force,
// LFS trước ref + khôi phục `lfs push --object-id`. Kiểm trong adapter kể cả khi gọi trực tiếp.
import { isOwnBranch, type AbortSignalLike, type ProcessResult, type PushCheckedRequest } from '@aidev/contracts';
import { GitCommandError, NETWORK_TIMEOUT_MS, WorkspaceError, type GitClient, type GitRunOptions } from './git.ts';
import { isGitLockError } from './lock.ts';

const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
/** Số oid mỗi lần `lfs push --object-id` (giữ dòng lệnh Windows < 32 K ký tự). */
const LFS_OIDS_PER_CALL = 100;

export interface PushCtx {
  git: GitClient;
  locked<T>(dir: string, signal: AbortSignalLike | undefined, fn: () => Promise<T>): Promise<T>;
  write(cwd: string, args: readonly string[], opts?: GitRunOptions): Promise<ProcessResult>;
}

/** R7: branch phải thuộc `aidev/<user>/` của chính dev và đúng dạng R1; `user` vắng → từ chối. */
export function assertOwnBranch(branch: string, user: string | undefined): void {
  if (user === undefined || user === '' || !isOwnBranch(branch, user)) {
    throw new WorkspaceError('namespace_violation', `Chỉ push lên aidev/${user ?? '?'}/… của chính dev, không phải "${branch}" (F10 R7)`);
  }
}

const isNonFastForward = (e: GitCommandError): boolean =>
  /\[rejected\][^\n]*\((non-fast-forward|fetch first)\)|\bnon-fast-forward\b/i.test(`${e.result.stdout}\n${e.result.stderr}`);

async function guard<T>(reason: 'lfs_push_failed' | 'push_rejected', fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (!(e instanceof GitCommandError) || isGitLockError(e)) throw e;
    if (reason === 'push_rejected' && isNonFastForward(e)) {
      throw new WorkspaceError(
        'non_fast_forward',
        'Branch trên remote đã có commit khác (non-fast-forward). aidev không bao giờ force push: hãy fork session sang branch mới, hoặc xử lý branch trên remote rồi chạy lại.',
      );
    }
    throw new WorkspaceError(reason, e.message);
  }
}

/** Oid LFS của mọi file LFS ở `sha` (`git lfs ls-files --long`). */
async function lfsOids(git: GitClient, wt: string, sha: string, signal?: AbortSignalLike): Promise<string[]> {
  const out = await git.out(wt, ['lfs', 'ls-files', '--long', sha], { signal });
  return [...new Set(out.split('\n').map((l) => l.trim().split(/\s+/)[0] ?? '').filter((o) => /^[0-9a-f]{64}$/.test(o)))];
}

export async function pushChecked(c: PushCtx, req: PushCheckedRequest): Promise<{ pushedSha: string }> {
  const { git, locked, write } = c;
  const sig = { signal: req.signal, timeoutMs: NETWORK_TIMEOUT_MS };
  assertOwnBranch(req.branch, req.user);
  if (!SHA.test(req.checkedSha)) throw new WorkspaceError('head_mismatch', `checkedSha không hợp lệ: ${req.checkedSha}`);
  if (req.remote.startsWith('-')) throw new WorkspaceError('git_failed', `Remote không hợp lệ: ${req.remote}`);
  await git.run(req.worktree, ['check-ref-format', `refs/heads/${req.branch}`]);
  const head = await git.out(req.worktree, ['rev-parse', 'HEAD']);
  if (head !== req.checkedSha) {
    throw new WorkspaceError('head_mismatch', `HEAD ${head} khác checkedSha ${req.checkedSha} (INV-06) — không push`);
  }
  await locked(req.worktree, req.signal, async () => {
    if (req.lfs) {
      // LFS TRƯỚC ref: hook pre-push của LFS không chạy (core.hooksPath rỗng). Đẩy ref trước thì remote-tracking
      // ref đã chứa commit → `git lfs push` coi object là "đã có" và im lặng bỏ qua (đo ở S6).
      await guard('lfs_push_failed', () => write(req.worktree, ['lfs', 'push', req.remote, req.checkedSha], sig));
      // Khôi phục (R5): đẩy theo oid mọi object của commit; object remote đã có thì LFS bỏ qua.
      const oids = await lfsOids(git, req.worktree, req.checkedSha, req.signal);
      for (let i = 0; i < oids.length; i += LFS_OIDS_PER_CALL) {
        const chunk = oids.slice(i, i + LFS_OIDS_PER_CALL);
        await guard('lfs_push_failed', () => write(req.worktree, ['lfs', 'push', '--object-id', req.remote, ...chunk], sig));
      }
    }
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
