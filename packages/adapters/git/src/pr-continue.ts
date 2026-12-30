// Đẩy tiếp vào PR đang review (F10 R8b; T-10-38): kiểm lại ngay trước khi đẩy. PR phải còn mở và branch trên remote đúng ở commit
// mà session tách ra; khác đi thì không đẩy, vì phần kiểm tra chưa chạy với commit đó. Không bao giờ force.
import type { AbortSignalLike, PrContinues } from '@aidev/contracts';
import { type GhClient, ghOk } from './gh.ts';
import { NETWORK_TIMEOUT_MS, WorkspaceError } from './git.ts';
import { assertOwnBranch, pushChecked, type PushCtx } from './push.ts';

export interface PushContinuedRequest {
  worktree: string;
  continues: PrContinues;
  /** Commit đã qua bước kiểm (INV-06); HEAD của worktree phải bằng commit này. */
  checkedSha: string;
  user: string;
  lfs: boolean;
  signal?: AbortSignalLike;
}

async function assertOpen(gh: GhClient | undefined, cwd: string, prUrl: string): Promise<void> {
  let state: unknown;
  try {
    if (gh && /^https:\/\/[^/?#\s]+\/[\w.-]+\/[\w.-]+\/pull\/\d+\/?$/.test(prUrl)) {
      const r = await gh.run(cwd, ['pr', 'view', prUrl, '--json', 'state'], { timeoutMs: NETWORK_TIMEOUT_MS });
      if (ghOk(r)) ({ state } = JSON.parse(r.stdout) as { state?: unknown });
    }
  } catch {
    // Không đọc được: báo ở dưới.
  }
  if (typeof state !== 'string') throw new WorkspaceError('pr_unreadable', `Chưa đọc được trạng thái của ${prUrl} nên chưa đẩy. Kiểm tra mạng và đăng nhập gh rồi chạy tiếp.`);
  if (state !== 'OPEN') throw new WorkspaceError('pr_not_open', `${prUrl} đã đóng hoặc đã gộp nên không đẩy tiếp vào đó.`);
}

export async function pushContinued(c: PushCtx, gh: GhClient | undefined, req: PushContinuedRequest): Promise<void> {
  const { worktree, continues, checkedSha, user, lfs, signal } = req;
  assertOwnBranch(continues.branch, user);
  const headOf = async () => (await c.git.out(worktree, ['ls-remote', 'origin', `refs/heads/${continues.branch}`], { signal, timeoutMs: NETWORK_TIMEOUT_MS })).split(/\s+/)[0];
  // Chạy lại bước sau khi đã đẩy xong (AC-10-31).
  if ((await headOf()) === checkedSha) return;
  await assertOpen(gh, worktree, continues.prUrl);
  const moved = () => new WorkspaceError('pr_head_moved', `Branch ${continues.branch} của PR đã có commit khác từ lúc bắt đầu sửa nên không đẩy.`);
  // Đọc lại sau lần gọi `gh`: khoảng hở còn lại do git tự chặn (non-fast-forward).
  if ((await headOf()) !== continues.sha) throw moved();
  try {
    await pushChecked(c, { worktree, remote: 'origin', checkedSha, branch: continues.branch, user, lfs, ...(signal && { signal }) });
  } catch (e) {
    throw e instanceof WorkspaceError && e.reason === 'non_fast_forward' ? moved() : e;
  }
}
