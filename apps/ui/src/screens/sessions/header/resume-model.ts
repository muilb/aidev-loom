// Hộp thoại "Chạy tiếp…" (F03 R1, 02 §2.5): phần thuần. Chọn bước đang dở hoặc một bước đứng trước nó, budget chỉ tăng
// (≤ trần `settings.budget.session`), dựng input `session.resume`. Engine kiểm lại tất cả.
import type { ApiError, ApiInput, Budget, StepView } from '@aidev/contracts';
import { validateRaise, type RaiseError } from '../chat/budget.ts';

export type ResumeBudgetField = 'tokens' | 'turns' | 'minutes';
export const RESUME_BUDGET_FIELDS: readonly ResumeBudgetField[] = ['tokens', 'turns', 'minutes'];
export type ResumeCap = Record<ResumeBudgetField, number>;

/** Bước chọn được: từ đầu tới bước đang dở (engine: `currentStepId`, vắng → bước đầu). Không thấy bước đang dở → chỉ bước đầu. */
export function resumeTargets(steps: readonly StepView[], currentStepId: string | null): { steps: StepView[]; current: string | null } {
  const current = currentStepId ?? steps[0]?.stepId ?? null;
  const idx = steps.findIndex((s) => s.stepId === current);
  return { steps: idx < 0 ? steps.slice(0, 1) : steps.slice(0, idx + 1), current: idx < 0 ? (steps[0]?.stepId ?? null) : current };
}

export type FieldCheck = { value: number } | { error: RaiseError } | { unlimited: true };

/** `minutes: null` = không giới hạn: không đặt được giới hạn mới (sẽ là giảm, 02 §14.2) → ô khoá. */
export function checkBudget(raw: Record<ResumeBudgetField, string>, current: Budget, cap: ResumeCap): Record<ResumeBudgetField, FieldCheck> {
  const one = (f: ResumeBudgetField): FieldCheck => {
    const cur = current[f];
    return cur === null ? { unlimited: true } : validateRaise(raw[f], cur, cap[f]);
  };
  return { tokens: one('tokens'), turns: one('turns'), minutes: one('minutes') };
}

/** Input `session.resume`; `null` khi còn ô sai. Chỉ gửi trường budget đã tăng, bước chỉ gửi khi khác bước đang dở. */
export function buildResumeInput(o: {
  sessionId: string; stepId: string | null; current: string | null; note: string; checks: Record<ResumeBudgetField, FieldCheck>; budget: Budget;
}): ApiInput<'session.resume'> | null {
  const raised: Partial<Record<ResumeBudgetField, number>> = {};
  for (const f of RESUME_BUDGET_FIELDS) {
    const c = o.checks[f];
    if ('error' in c) return null;
    if ('value' in c && c.value !== o.budget[f]) raised[f] = c.value;
  }
  return {
    sessionId: o.sessionId,
    ...(o.stepId !== null && o.stepId !== o.current ? { fromStepId: o.stepId } : {}),
    ...(o.note.trim() !== '' ? { note: o.note } : {}),
    ...(Object.keys(raised).length > 0 ? { budget: raised } : {}),
  };
}

/** `conflict` vì worktree (HEAD lệch commit cuối, không đọc được worktree) → gợi ý chạy lại từ đầu bằng session mới. */
export function worktreeConflict(e: ApiError | null): 'head_moved' | 'workspace_missing' | null {
  if (e?.code !== 'conflict') return null;
  return e.reason === 'head_moved' || e.reason === 'workspace_missing' ? e.reason : null;
}

/** Lỗi budget engine trả (`fieldErrors['budget.tokens']`: `over_cap` / `decrease`) → cùng mã với kiểm ở UI. */
export function serverBudgetError(e: ApiError | null, f: ResumeBudgetField): RaiseError | null {
  const v = e?.fieldErrors?.[`budget.${f}`];
  if (v === undefined) return null;
  return v === 'decrease' ? 'not_higher' : v === 'over_cap' ? 'over_cap' : 'not_number';
}
