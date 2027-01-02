// Step type `git.pr` (F10 R5, R5b, R6; 02 §4, F10 §6; T-10-11). Mọi kiểm tra nằm ở `ctx.git.pushAndPr` của lõi (T-10-09,
// T-08-08): `checkedSha` chỉ lấy từ bước `policy` passed / override đứng ngay trước (INV-08), HEAD == `checkedSha` (INV-06),
// base status trước push (xung đột → event `base_conflict` + mục "Xung đột với base" trong body), push đúng sha + PR /
// link compare / `local`, event `pushed` / `pr_created`. Bước chỉ đổi lỗi thành lý do của bước và kiểm output theo
// `GitPrOutputSchema`. Không đẩy tiếp được vào PR cũ (R8b) thì lần chạy lỗi giữ lại mã lý do, để màn hình đưa ra "Mở PR mới" (T-10-54); `origin` đổi (R5) cũng vậy.
import { type GitPrBlockedOutput, GitPrBlockedOutputSchema, type GitPrRemoteChangedOutput, type GitPrOutput, GitPrOutputSchema, type GitPrWith, GitPrWithSchema } from '@aidev/contracts';
import type { StepContext, StepResult, StepType } from '@aidev/kernel';

type ErrorReason = 'config_error' | 'workspace_error' | 'internal_error';

/**
 * Lỗi từ `ctx.git.pushAndPr`: `GitGatewayError` của lõi (`workspace_error` kèm `reason`: `checked_sha_missing`,
 * `head_mismatch`, `pin_missing`; `config_error` kèm `identity_missing`), `WorkspaceError` của `adapters/git`
 * (`workspace_error` kèm `reason`: push bị từ chối, `lock_busy`…), lỗi khác → `internal_error`.
 */
function classify(err: unknown): { reason: ErrorReason; detail: string | null } {
  const e = (typeof err === 'object' && err !== null ? err : {}) as { code?: unknown; reason?: unknown };
  const detail = typeof e.reason === 'string' ? e.reason : null;
  if (e.code === 'config_error' || e.code === 'workspace_error') return { reason: e.code, detail };
  return { reason: 'internal_error', detail: null };
}

/** `origin` đổi (F10 R5): giữ mã trong output để màn hình hiện cách đi tiếp. */
const REMOTE_CHANGED: GitPrRemoteChangedOutput = { remoteChanged: true };

const errMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err)).slice(0, 2000);
const interrupted = (): StepResult<GitPrOutput> => ({ status: 'failed', reason: 'interrupted', findings: [], message: 'Bước git.pr bị huỷ' });

export async function runGitPrStep(ctx: StepContext<GitPrWith>): Promise<StepResult<GitPrOutput | GitPrBlockedOutput | GitPrRemoteChangedOutput>> {
  if (!ctx.workspace) return { status: 'failed', reason: 'config_error', findings: [], message: 'Bước git.pr cần session có worktree' };
  if (ctx.signal.aborted) return interrupted();
  let raw: unknown;
  try {
    raw = await ctx.git.pushAndPr();
  } catch (err) {
    if (ctx.signal.aborted) return interrupted();
    const { reason, detail } = classify(err);
    const blocked = reason !== 'workspace_error' ? undefined : detail === 'remote_changed' ? REMOTE_CHANGED : GitPrBlockedOutputSchema.safeParse({ pushBlocked: detail }).data;
    return { status: 'failed', reason, ...(blocked && { output: blocked }), findings: [], message: `${detail ? `[${detail}] ` : ''}${errMessage(err)}` };
  }
  const output = GitPrOutputSchema.safeParse(raw);
  if (!output.success) return { status: 'failed', reason: 'internal_error', findings: [], message: `ctx.git.pushAndPr trả kết quả sai dạng: ${output.error.message.slice(0, 1000)}` };
  return { status: 'passed', output: output.data, findings: [] };
}

export const gitPrStep: StepType<GitPrWith, GitPrOutput | GitPrBlockedOutput | GitPrRemoteChangedOutput> = {
  id: 'git.pr',
  // Vắng `with` trong YAML = `{}` (contracts F10 §6).
  parseConfig: (raw) => GitPrWithSchema.parse(raw ?? {}),
  // Chạy lại: push cùng sha lên cùng branch là no-op, PR đã mở → `createPr` trả link PR cũ; không ghi file được theo dõi.
  defaults: { timeoutMin: 10, resumable: true, writes: false },
  run: runGitPrStep,
};
