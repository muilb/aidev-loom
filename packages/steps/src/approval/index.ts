// Step type `approval` (F09 R1, R2, R6, R10, R13; 02 §4, §9; T-09-06). Bước chỉ gom dữ liệu hiển thị rồi gọi
// `ctx.human.requestApproval` → `waiting(approval)`: `service-review` kiểm payload (`ApprovalPayloadSchema`) và ghi bản ghi
// `approvals`, lõi (`kernel/human`) chuyển `running → waiting` và áp quyết định khi session chạy lại (approve → `passed`,
// `request_changes` → goto `on_changes`, `reject` → `failed`) — bước không đọc `outcome` lần hai.
// Payload thẻ `plan` / `changes` (contracts `ReviewApprovalPayloadSchema`, strict): `show`, `headSha`, `baseStatus`
// (R13, chỉ khi `show` có `diff`), `scopeDrift`, `scopeDiffLateMs` (R10, chỉ khi có `diff`). Nội dung từng khối (output bước plan, số dòng
// +/− của diff, kết quả check cuối) UI đọc theo `stepRunId` / `headSha` qua `approval.get` và query session — payload
// không có trường cho chúng. `baseStatus` / `scopeDrift` chỉ để hiển thị: lỗi → `null`, không chặn, không đổi
// quyết định (INV-15).
import {
  type ApprovalWith, ApprovalWithSchema, type BaseStatus, BaseStatusSchema, type CheckRunner, IdSchema, parseExpiresIn, type Question,
} from '@aidev/contracts';
import type { StepContext, StepResult, StepType } from '@aidev/kernel';

/** Điểm `approval.scope_drift` (F14 §4.4: ngưỡng 0.7, không chắc → không hiện gì). */
export const SCOPE_DRIFT_THRESHOLD = 0.7;
/** Đúng câu đã đo ở spike S10 (ngưỡng 0.7 của ADR-010 chỉ có nghĩa với câu này). */
const SCOPE_DRIFT_QUESTION: Question = {
  type: 'noul',
  instructions: 'Does this diff make changes that go beyond the scope of the task?',
  criteria: {
    true: 'At least one change in the diff is unrelated to the task or goes beyond what the task asks for',
    false: 'Every change in the diff is needed for the task (tests and docs for the change count as in scope)',
  },
};

/** Văn bản diff đã commit `from..to` để hỏi phạm vi, đã bỏ nội dung file nhạy cảm; rỗng = không có gì đổi; `null` = Jev tắt, hết lượt hay chưa có khoá nên không đọc; `lateMs` = đọc quá hạn này, thẻ nói ra (T-09-20). */
export type ScopeDiffPort = (from: string, to: string, signal: AbortSignal) => Promise<string | null | { lateMs: number }>;
/** Khai tạm trên `ctx.checks`: `CheckGateway` / `StepContextPorts` của contracts chưa có cổng này. `engine-host` cài. */
export type ScopeDiffCapable = CheckRunner & { scopeDiff?: ScopeDiffPort };

export interface ScopeDrift {
  decisionId: string;
  probability: number;
}
/** Phần của payload về gợi ý phạm vi. */
export interface ScopeHint {
  scopeDrift: ScopeDrift | null;
  scopeDiffLateMs?: number;
}
const NO_HINT: ScopeHint = { scopeDrift: null };

/** `plan` khi thẻ không có `diff` (duyệt plan), ngược lại `changes`. */
export const approvalKindOf = (show: readonly string[]): 'plan' | 'changes' => (show.includes('diff') ? 'changes' : 'plan');

/** R13: base đã tiến (gateway git, T-10-09). Không có worktree / lỗi / sai dạng → `null` (chỉ hiển thị). */
async function baseStatusOf(ctx: StepContext<ApprovalWith>): Promise<BaseStatus | null> {
  if (!ctx.workspace) return null;
  try {
    const r = BaseStatusSchema.nullable().safeParse(await ctx.git.baseStatus());
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

/**
 * R10: chỗ gọi duy nhất của `approval.scope_drift` (F14 R13, T-14-10). Hỏi về diff đã commit `baseSha..headSha`; chưa có commit
 * nào thì không hỏi. Jev tắt / lỗi / chậm / hết lượt / không chắc, hay không đọc được diff → `scopeDrift` null; riêng đọc diff quá hạn thì kèm hạn đó. Kết quả chỉ vào payload.
 */
export async function scopeDriftOf(ctx: StepContext<ApprovalWith>, headSha: string): Promise<ScopeHint> {
  const read = (ctx.checks as ScopeDiffCapable).scopeDiff;
  const from = ctx.workspace?.baseSha;
  if (!read || from === undefined || from === headSha) return NO_HINT;
  const task = [ctx.session.title, ctx.session.request ?? ''].filter((s) => s !== '').join('\n\n');
  try {
    const diff = await read(from, headSha, ctx.signal);
    if (diff === '') return NO_HINT;
    if (diff !== null && typeof diff === 'object') return { scopeDrift: null, scopeDiffLateMs: diff.lateMs };
    const out = await ctx.decide.ask({
      point: 'approval.scope_drift',
      state: [{ title: 'Task', text: task }, ...(diff === null ? [] : [{ title: 'Diff', text: diff, untrusted: true }])],
      question: SCOPE_DRIFT_QUESTION,
      rule: { threshold: SCOPE_DRIFT_THRESHOLD },
      onUncertain: 'safe',
      subject: { type: 'step_run', id: ctx.stepRunId },
    }, ctx.signal);
    // Không có diff: hỏi chỉ để có bản ghi vì sao không hỏi được (nơi cấp `scopeDiff` giữ cho lần hỏi này không gửi gì).
    if (diff === null || out.kind !== 'decided' || out.answer?.type !== 'noul') return NO_HINT;
    const p = out.answer.p;
    if (!IdSchema.safeParse(out.decisionId).success || !Number.isFinite(p) || p < 0 || p > 1) return NO_HINT;
    return { scopeDrift: { decisionId: out.decisionId, probability: p } };
  } catch {
    return NO_HINT;
  }
}

const interrupted = (): StepResult<never> => ({ status: 'failed', reason: 'interrupted', findings: [], message: 'Bước approval bị huỷ' });

export async function runApprovalStep(ctx: StepContext<ApprovalWith>): Promise<StepResult<never>> {
  const c = ctx.config;
  if (ctx.signal.aborted) return interrupted();
  // Không có worktree thì không có diff để hỏi base / Jev (thẻ vẫn là `changes` theo `show`).
  const diff = c.show.includes('diff') && ctx.workspace !== undefined;
  let headSha: string | null = null;
  if (ctx.workspace) {
    try {
      headSha = await ctx.workspace.head();
    } catch (err) {
      if (ctx.signal.aborted) return interrupted();
      return { status: 'failed', reason: 'workspace_error', findings: [], message: (err instanceof Error ? err.message : String(err)).slice(0, 2000) };
    }
  }
  const [baseStatus, hint] = diff && headSha !== null ? await Promise.all([baseStatusOf(ctx), scopeDriftOf(ctx, headSha)]) : [null, NO_HINT];
  if (ctx.signal.aborted) return interrupted();
  const expiresInMs = c.expires_in === undefined ? null : parseExpiresIn(c.expires_in);
  // Yêu cầu là lời gọi cuối: lõi ghép yêu cầu với kết quả `waiting` trả về ngay sau.
  return ctx.human.requestApproval({
    kind: approvalKindOf(c.show),
    title: c.title,
    payload: { show: c.show, headSha, baseStatus, ...hint },
    ...(expiresInMs === null ? {} : { expiresInMs }),
    ...(c.on_changes ? { onChanges: c.on_changes } : {}),
  });
}

export const approvalStep: StepType<ApprovalWith, never> = {
  id: 'approval',
  parseConfig: (raw) => ApprovalWithSchema.parse(raw),
  // Hết hạn → `failed: approval_expired`, resume chạy lại bước (tạo approval mới, R6). Không ghi workspace.
  defaults: { timeoutMin: 5, resumable: true, writes: false },
  run: runApprovalStep,
};
