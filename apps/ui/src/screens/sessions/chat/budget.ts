// Tăng budget khi chat chạm trần (F04 R9, AC-04-10): chỉ tăng, không vượt trần (F02 R6b, 02 §14.2). Thuần.
// Phase 1 chưa có trần riêng của project trong contract → trần = `settings.budget.session` (≤ APP_BUDGET_CAP).
import { APP_BUDGET_CAP, type SessionDetail } from '@aidev/contracts';

export type BudgetField = 'tokens' | 'turns';
export const BUDGET_FIELDS: readonly BudgetField[] = ['tokens', 'turns'];
export type BudgetCap = Record<BudgetField, number>;
export type RaiseError = 'not_number' | 'not_higher' | 'over_cap';

/** Chat dừng vì chạm trần budget → hỏi tăng / kết thúc. */
export function needsBudgetAnswer(s: Pick<SessionDetail, 'state' | 'stateReason' | 'resumable'>): boolean {
  return s.state === 'failed' && s.stateReason === 'budget_exceeded' && s.resumable;
}

export function budgetCap(sessionCap: { tokens: number; turns: number } | undefined): BudgetCap {
  return {
    tokens: Math.min(sessionCap?.tokens ?? APP_BUDGET_CAP.tokens, APP_BUDGET_CAP.tokens),
    turns: Math.min(sessionCap?.turns ?? APP_BUDGET_CAP.turns, APP_BUDGET_CAP.turns),
  };
}

/** Đề xuất: gấp đôi budget hiện tại, không vượt trần. */
export function proposeRaise(current: BudgetCap, cap: BudgetCap): BudgetCap {
  return { tokens: Math.min(current.tokens * 2, cap.tokens), turns: Math.min(current.turns * 2, cap.turns) };
}

/** Giá trị mới phải là số nguyên ≥ hiện tại (giữ nguyên được), ≤ trần; ít nhất một trường phải tăng. */
export function validateRaise(raw: string, current: number, cap: number): { value: number } | { error: RaiseError } {
  if (!/^\d+$/.test(raw.trim())) return { error: 'not_number' };
  const value = Number(raw.trim());
  if (value < current) return { error: 'not_higher' };
  if (value > cap) return { error: 'over_cap' };
  return { value };
}
