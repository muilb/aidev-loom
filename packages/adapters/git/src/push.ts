// Push đúng sha đã kiểm (F10 R5, R7; INV-06): chỉ `refs/heads/aidev/<user>/…` của chính dev, không bao giờ force,
// LFS trước ref + khôi phục `lfs push --object-id`. Kiểm trong adapter kể cả khi gọi trực tiếp.
import { isOwnBranch, isOwnMemoryBranch, type AbortSignalLike, type ProcessResult, type PushCheckedRequest } from '@aidev/contracts';
import { GitCommandError, NETWORK_TIMEOUT_MS, WorkspaceError, type GitClient, type GitRunOptions } from './git.ts';
import { isGitLockError } from './lock.ts';
import { readOrigin, shownAddress } from './origin-address.ts';

const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
/** Số oid mỗi lần `lfs push --object-id` (giữ dòng lệnh Windows < 32 K ký tự). */
const LFS_OIDS_PER_CALL = 100;

export interface PushCtx {
  git: GitClient;
  locked<T>(dir: string, signal: AbortSignalLike | undefined, fn: () => Promise<T>): Promise<T>;
  write(cwd: string, args: readonly string[], opts?: GitRunOptions): Promise<ProcessResult>;
}

/** R7: branch phải thuộc `aidev/<user>/` của chính dev, đúng dạng R1 hoặc là branch PR bài học (F15 R39); `user` vắng → từ chối. */
export function assertOwnBranch(branch: string, user: string | undefined): void {
  if (user === undefined || user === '' || !(isOwnBranch(branch, user) || isOwnMemoryBranch(branch, user))) {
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

const SIG = (signal: AbortSignalLike | undefined) => ({ signal, timeoutMs: NETWORK_TIMEOUT_MS });
type PushTarget = Pick<PushCheckedRequest, 'remote' | 'branch' | 'user' | 'checkedSha' | 'expectOrigin' | 'signal'>;

/**
 * Ngay trước khi đẩy (trước phần LFS, rồi lại ngay trước khi đẩy branch), và trước khi xoá branch trên remote: `origin` phải còn đúng địa chỉ app đã ghi nhận (F10 R5). Khác, hay có thêm địa chỉ thứ hai, thì không đẩy gì.
 * Dùng chung cho commit của session, commit PR bài học và xoá branch (F10 R9).
 */
export async function assertOrigin(git: GitClient, dir: string, r: Pick<PushTarget, 'remote' | 'expectOrigin' | 'signal'>): Promise<void> {
  const expected = r.expectOrigin;
  if (expected === undefined) return;
  if (r.remote !== 'origin') throw new WorkspaceError('git_failed', `Chỉ kiểm được địa chỉ của origin, không phải "${r.remote}"`);
  const at = await readOrigin(git, dir, { signal: r.signal });
  if (at !== null && expected.matches(at)) return;
  const shown = [...new Set([...(at?.fetch ?? []), ...(at?.push ?? [])].map((url) => shownAddress(url) ?? '(địa chỉ có thông tin đăng nhập)'))];
  throw new WorkspaceError('remote_changed', `Địa chỉ của origin lúc này (${shown.slice(0, 3).join(', ') || 'không có'}) khác địa chỉ app đã ghi nhận nên chưa đẩy gì. ${expected.fix}`);
}

async function assertTarget(git: GitClient, dir: string, req: PushTarget): Promise<void> {
  assertOwnBranch(req.branch, req.user);
  if (!SHA.test(req.checkedSha)) throw new WorkspaceError('head_mismatch', `checkedSha không hợp lệ: ${req.checkedSha}`);
  if (req.remote.startsWith('-')) throw new WorkspaceError('git_failed', `Remote không hợp lệ: ${req.remote}`);
  await git.run(dir, ['check-ref-format', `refs/heads/${req.branch}`]);
}

/** Refspec tường minh sha:ref, không `+` (không bao giờ force), không hook. */
const pushRef = (c: PushCtx, dir: string, r: PushTarget): Promise<unknown> =>
  guard('push_rejected', () => c.write(dir, ['push', '--no-verify', '--porcelain', '--recurse-submodules=no', r.remote, `${r.checkedSha}:refs/heads/${r.branch}`], SIG(r.signal)));

async function assertRemote(git: GitClient, dir: string, r: PushTarget): Promise<void> {
  const remote = await git.out(dir, ['ls-remote', r.remote, `refs/heads/${r.branch}`], SIG(r.signal));
  const remoteSha = remote.split(/\s+/)[0] ?? '';
  if (remoteSha !== r.checkedSha) {
    throw new WorkspaceError('remote_mismatch', `Remote ref ${remoteSha || '(không có)'} khác ${r.checkedSha} sau khi push`);
  }
}

export async function pushChecked(c: PushCtx, req: PushCheckedRequest): Promise<{ pushedSha: string }> {
  const { git, locked, write } = c;
  const sig = SIG(req.signal);
  await assertTarget(git, req.worktree, req);
  const head = await git.out(req.worktree, ['rev-parse', 'HEAD']);
  if (head !== req.checkedSha) {
    throw new WorkspaceError('head_mismatch', `HEAD ${head} khác checkedSha ${req.checkedSha} (INV-06) — không push`);
  }
  await locked(req.worktree, req.signal, async () => {
    await assertOrigin(git, req.worktree, req);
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
      // Phần LFS có thể lâu: kiểm lại ngay trước khi đẩy branch.
      await assertOrigin(git, req.worktree, req);
    }
    await pushRef(c, req.worktree, req);
  });
  await assertRemote(git, req.worktree, req);
  return { pushedSha: req.checkedSha };
}

export type PushCommitRequest = PushTarget & { repo: string };
/** Đẩy một commit không nằm trên worktree nào (F15 R39): branch `branch` ở local phải đang trỏ đúng commit đó. */
export async function pushCommit(c: PushCtx, req: PushCommitRequest): Promise<void> {
  await assertTarget(c.git, req.repo, req);
  const at = await c.git.run(req.repo, ['rev-parse', '--verify', '-q', `refs/heads/${req.branch}`], { okCodes: [0, 1] });
  if (at.stdout.trim() !== req.checkedSha) throw new WorkspaceError('head_mismatch', `Branch ${req.branch} không còn ở commit ${req.checkedSha}`);
  await c.locked(req.repo, req.signal, async () => {
    await assertOrigin(c.git, req.repo, req);
    await pushRef(c, req.repo, req);
  });
  await assertRemote(c.git, req.repo, req);
}
