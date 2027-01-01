// Đẩy tiếp vào PR đang review (F10 R8b; T-10-38): kiểm lại ngay trước khi đẩy. PR phải còn mở và branch trên remote đúng ở commit
// mà session tách ra; khác đi thì không đẩy, vì phần kiểm tra chưa chạy với commit đó. Không bao giờ force.
import type { AbortSignalLike, ExpectedOrigin, PrContinues } from '@aidev/contracts';
import { type GhClient, ghOk } from './gh.ts';
import { NETWORK_TIMEOUT_MS, WorkspaceError } from './git.ts';
import { isPrUrl } from './pr-body.ts';
import { assertOrigin, assertOwnBranch, pushChecked, type PushCtx } from './push.ts';

export interface PushContinuedRequest {
  worktree: string;
  continues: PrContinues;
  /** Commit đã qua bước kiểm (INV-06); HEAD của worktree phải bằng commit này. */
  checkedSha: string;
  user: string;
  lfs: boolean;
  expectOrigin?: ExpectedOrigin | undefined;
  signal?: AbortSignalLike;
}

type PrHead = { state: string; headRefName: string; isCrossRepository: boolean };

/** `null` = không đọc được, vì bất kỳ lý do gì. */
async function readPr(gh: GhClient | undefined, cwd: string, prUrl: string): Promise<PrHead | null> {
  if (!gh || !isPrUrl(prUrl)) return null;
  try {
    const r = await gh.run(cwd, ['pr', 'view', prUrl, '--json', 'state,headRefName,isCrossRepository'], { timeoutMs: NETWORK_TIMEOUT_MS });
    const pr = (ghOk(r) ? JSON.parse(r.stdout) : null) as { [K in keyof PrHead]?: unknown } | null;
    return typeof pr?.state === 'string' && typeof pr.headRefName === 'string' && typeof pr.isCrossRepository === 'boolean' ? (pr as PrHead) : null;
  } catch {
    return null;
  }
}

/** PR còn mở, và đúng là PR của branch sẽ đẩy tới, ở chính repo này. */
async function assertPr(gh: GhClient | undefined, cwd: string, { prUrl, branch }: PrContinues): Promise<void> {
  const pr = await readPr(gh, cwd, prUrl);
  if (!pr) throw new WorkspaceError('pr_unreadable', `Chưa đọc được trạng thái của ${prUrl} nên chưa đẩy. Kiểm tra mạng và đăng nhập gh rồi chạy tiếp.`);
  if (pr.state !== 'OPEN') throw new WorkspaceError('pr_not_open', `${prUrl} đã đóng hoặc đã gộp nên không đẩy tiếp vào đó.`);
  if (pr.isCrossRepository || pr.headRefName !== branch) throw new WorkspaceError('pr_branch_mismatch', `${prUrl} không phải PR của branch ${branch} ở repo này nên không đẩy.`);
}

export async function pushContinued(c: PushCtx, gh: GhClient | undefined, req: PushContinuedRequest): Promise<void> {
  const { worktree, continues, checkedSha, user, lfs, expectOrigin, signal } = req;
  assertOwnBranch(continues.branch, user);
  // Trước cả lần đọc remote đầu tiên: origin lạ thì câu trả lời của nó cũng không tin được.
  await assertOrigin(c.git, worktree, { remote: 'origin', expectOrigin, signal });
  const headOf = async () => (await c.git.out(worktree, ['ls-remote', 'origin', `refs/heads/${continues.branch}`], { signal, timeoutMs: NETWORK_TIMEOUT_MS })).split(/\s+/)[0];
  // Chạy lại bước sau khi đã đẩy xong (AC-10-31).
  if ((await headOf()) === checkedSha) return;
  await assertPr(gh, worktree, continues);
  const moved = () => new WorkspaceError('pr_head_moved', `Branch ${continues.branch} của PR đã có commit khác từ lúc bắt đầu sửa nên không đẩy.`);
  // Đọc lại sau lần gọi `gh`: khoảng hở còn lại do git tự chặn (non-fast-forward).
  if ((await headOf()) !== continues.sha) throw moved();
  try {
    await pushChecked(c, { worktree, remote: 'origin', checkedSha, branch: continues.branch, user, lfs, expectOrigin, ...(signal && { signal }) });
  } catch (e) {
    throw e instanceof WorkspaceError && e.reason === 'non_fast_forward' ? moved() : e;
  }
}
