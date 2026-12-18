// Step type `approval` (F09 R1, R2, R6, R10, R13; 02 §4, §9; T-09-06). Bước chỉ gom dữ liệu hiển thị rồi gọi
// `ctx.human.requestApproval` → `waiting(approval)`: `service-review` kiểm payload (`ApprovalPayloadSchema`) và ghi bản ghi
// `approvals`, lõi (`kernel/human`) chuyển `running → waiting` và áp quyết định khi session chạy lại (approve → `passed`,
// `request_changes` → goto `on_changes`, `reject` → `failed`) — bước không đọc `outcome` lần hai.
// Payload thẻ `plan` / `changes` (contracts `ReviewApprovalPayloadSchema`, strict): `show`, `headSha`, `baseStatus`
// (R13, chỉ khi `show` có `diff`), `scopeDrift` (R10, chỉ khi có `diff`). Nội dung từng khối (output bước plan, số dòng
// +/− của diff, kết quả check cuối) UI đọc theo `stepRunId` / `headSha` qua `approval.get` và query session — payload
// không có trường cho chúng. `baseStatus` / `scopeDrift` chỉ để hiển thị: lỗi → `null`, không chặn, không đổi
// quyết định (INV-15).
import {
  type ApprovalWith, ApprovalWithSchema, type BaseStatus, BaseStatusSchema, IdSchema, parseExpiresIn,
} from '@aidev/contracts';
import type { StepContext, StepResult, StepType } from '@aidev/kernel';

/** Điểm `approval.scope_drift` (F14 §4.4: ngưỡng 0.7, không chắc → không hiện gì). */
export const SCOPE_DRIFT_THRESHOLD = 0.7;
/** Số file đổi tối đa đưa vào state của câu hỏi `scope_drift`. */
const SCOPE_DRIFT_MAX_FILES = 200;

export interface ScopeDrift {
  decisionId: string;
  probability: number;
}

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
 * R10: chỗ gọi `approval.scope_drift` qua `ctx.decide` (F14 R13). Chưa có Decider (gateway ném `unsupported`), project
 * tắt Jev (`escalate_human`), không chắc / lỗi → `null`. Kết quả chỉ vào payload; T-14-10 hoàn thiện state câu hỏi.
 */
export async function scopeDriftOf(ctx: StepContext<ApprovalWith>, files: readonly string[]): Promise<ScopeDrift | null> {
  const task = [ctx.session.title, ctx.session.request ?? ''].filter((s) => s !== '').join('\n\n');
  const list = files.slice(0, SCOPE_DRIFT_MAX_FILES).join('\n') + (files.length > SCOPE_DRIFT_MAX_FILES ? `\n… và ${files.length - SCOPE_DRIFT_MAX_FILES} file khác` : '');
  try {
    const out = await ctx.decide.ask({
      point: 'approval.scope_drift',
      state: [{ title: 'Task', text: task }, { title: 'Diff (file đổi)', text: list, untrusted: true }],
      question: { type: 'noul', instructions: 'Diff có làm việc ngoài phạm vi task không?' },
      rule: { threshold: SCOPE_DRIFT_THRESHOLD },
      onUncertain: 'safe',
      subject: { type: 'step_run', id: ctx.stepRunId },
    }, ctx.signal);
    if (out.kind !== 'decided' || out.answer?.type !== 'noul') return null;
    const p = out.answer.p;
    if (!IdSchema.safeParse(out.decisionId).success || !Number.isFinite(p) || p < 0 || p > 1) return null;
    return { decisionId: out.decisionId, probability: p };
  } catch {
    return null;
  }
}

const interrupted = (): StepResult<never> => ({ status: 'failed', reason: 'interrupted', findings: [], message: 'Bước approval bị huỷ' });

export async function runApprovalStep(ctx: StepContext<ApprovalWith>): Promise<StepResult<never>> {
  const c = ctx.config;
  if (ctx.signal.aborted) return interrupted();
  // Không có worktree thì không có diff để hỏi base / Jev (thẻ vẫn là `changes` theo `show`).
  const diff = c.show.includes('diff') && ctx.workspace !== undefined;
  let headSha: string | null = null;
  let files: readonly string[] = [];
  if (ctx.workspace) {
    try {
      headSha = await ctx.workspace.head();
      if (diff) files = await ctx.workspace.changedFiles();
    } catch (err) {
      if (ctx.signal.aborted) return interrupted();
      return { status: 'failed', reason: 'workspace_error', findings: [], message: (err instanceof Error ? err.message : String(err)).slice(0, 2000) };
    }
  }
  const [baseStatus, scopeDrift] = diff ? await Promise.all([baseStatusOf(ctx), scopeDriftOf(ctx, files)]) : [null, null];
  if (ctx.signal.aborted) return interrupted();
  const expiresInMs = c.expires_in === undefined ? null : parseExpiresIn(c.expires_in);
  // Yêu cầu là lời gọi cuối: lõi ghép yêu cầu với kết quả `waiting` trả về ngay sau.
  return ctx.human.requestApproval({
    kind: approvalKindOf(c.show),
    title: c.title,
    payload: { show: c.show, headSha, baseStatus, scopeDrift },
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
