// Tăng budget khi chat chạm trần (F04 R9, AC-04-10): chỉ tăng, không vượt trần (F02 R6b, 02 §14.2). Thuần.
// Trần = `settings.budget.session` đang đặt (F12 R9, T-12-25); `APP_BUDGET_CAP` chỉ dùng khi chưa đọc được Settings.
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
    tokens: sessionCap?.tokens ?? APP_BUDGET_CAP.tokens,
    turns: sessionCap?.turns ?? APP_BUDGET_CAP.turns,
  };
}

/** Đề xuất: gấp đôi budget hiện tại, không vượt trần; trần đã hạ xuống dưới budget hiện tại → giữ nguyên trường đó. */
export function proposeRaise(current: BudgetCap, cap: BudgetCap): BudgetCap {
  const raise = (f: BudgetField) => Math.max(current[f], Math.min(current[f] * 2, cap[f]));
  return { tokens: raise('tokens'), turns: raise('turns') };
}

/** Giá trị mới phải là số nguyên ≥ hiện tại, ≤ trần; giữ nguyên thì luôn được, kể cả khi trần đã hạ (như engine); ít nhất một trường phải tăng. */
export function validateRaise(raw: string, current: number, cap: number): { value: number } | { error: RaiseError } {
  if (!/^\d+$/.test(raw.trim())) return { error: 'not_number' };
  const value = Number(raw.trim());
  if (value < current) return { error: 'not_higher' };
  if (value > cap && value !== current) return { error: 'over_cap' };
  return { value };
}
