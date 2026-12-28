// Step type `git.commit` (F10 R4, 02 §4, F10 §6; T-10-10). `with.message` đã render template (02 §3.5) → `ctx.git.commit`
// (lõi, T-10-09: `git add -A`, danh tính dev, trailer `Aidev-Session` / `Aidev-Workflow` / `AI-Agent`, không hook, không
// ký). Không có thay đổi → `passed` với `{sha: null, empty: true}`. `baseSha` không còn là tổ tiên HEAD (agent rebase /
// reset) → `failed: workspace_error` (AC-10-04); thiếu danh tính → `config_error` (AC-10-16). Lõi ghi `head_before` /
// `head_after` của step run (`defaults.recordHead`).
import { type GitCommitOutput, GitCommitOutputSchema, type GitCommitWith, GitCommitWithSchema } from '@aidev/contracts';
import type { StepContext, StepResult, StepType } from '@aidev/kernel';

type ErrorReason = 'config_error' | 'workspace_error' | 'internal_error';

/**
 * Lỗi từ `ctx.git.commit`: `GitGatewayError` của lõi (`config_error` / `workspace_error` kèm `reason`), `WorkspaceError`
 * của `adapters/git` (`workspace_error` kèm `reason`: `base_not_ancestor`, `lock_busy`…), lỗi khác → `internal_error`.
 */
function classify(err: unknown): { reason: ErrorReason; detail: string | null } {
  const e = (typeof err === 'object' && err !== null ? err : {}) as { code?: unknown; reason?: unknown };
  const detail = typeof e.reason === 'string' ? e.reason : null;
  if (e.code === 'config_error' || e.code === 'workspace_error') return { reason: e.code, detail };
  return { reason: 'internal_error', detail: null };
}

const errMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err)).slice(0, 2000);

export async function runGitCommitStep(ctx: StepContext<GitCommitWith>): Promise<StepResult<GitCommitOutput>> {
  if (!ctx.workspace) return { status: 'failed', reason: 'config_error', findings: [], message: 'Bước git.commit cần session có worktree' };
  if (ctx.signal.aborted) return { status: 'failed', reason: 'interrupted', findings: [], message: 'Bước git.commit bị huỷ' };
  let sha: string | null;
  try {
    ({ sha } = await ctx.git.commit(ctx.config.message));
  } catch (err) {
    if (ctx.signal.aborted) return { status: 'failed', reason: 'interrupted', findings: [], message: 'Bước git.commit bị huỷ' };
    const { reason, detail } = classify(err);
    return { status: 'failed', reason, findings: [], message: `${detail ? `[${detail}] ` : ''}${errMessage(err)}` };
  }
  const output = GitCommitOutputSchema.safeParse({ sha, empty: sha === null });
  if (!output.success) return { status: 'failed', reason: 'internal_error', findings: [], message: `ctx.git.commit trả sha không hợp lệ: ${String(sha)}` };
  return { status: 'passed', output: output.data, findings: [] };
}

export const gitCommitStep: StepType<GitCommitWith, GitCommitOutput> = {
  id: 'git.commit',
  parseConfig: (raw) => GitCommitWithSchema.parse(raw),
  // Chạy lại sau khi dừng giữa chừng: commit đã ghi → lần sau không có thay đổi (`empty`), chưa ghi → commit lại; không
  // ghi file được theo dõi (chỉ index + HEAD). `writes`: cổng tạo session đòi danh tính git (F02 R7, F10 R4, T-12-18).
  defaults: { timeoutMin: 5, resumable: true, writes: true, recordHead: true },
  run: runGitCommitStep,
};
