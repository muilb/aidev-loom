// kernel/budget — ngân sách session (02 §14.2, INV-09): kiểm trước mỗi lượt agent và sau mỗi `usage`; chạm trần →
// lượt bị dừng, session `failed: budget_exceeded` (resumable) + event `budget_exceeded {action}`; tăng budget qua
// `session.resume({id, budget})` (chỉ tăng, ≤ trần app) + event `budget_changed`. Cây `fanout` là Phase 4.
import { APP_BUDGET_CAP, ApiFailure, apiError, type Budget, type BudgetInput, type SessionUsage } from '@aidev/contracts';
import type { Emit } from '../events/index.ts';
import type { KernelRouter, KernelServices } from '../services.ts';
import { requireSessionRow, ZERO_SESSION_USAGE, type SessionRow } from '../session/repo.ts';

export type BudgetField = keyof Budget;

export interface BudgetBreach {
  field: BudgetField;
  limit: number;
  used: number;
}

export function rowBudget(row: Pick<SessionRow, 'budgetJson'>): Budget {
  return row.budgetJson ? (JSON.parse(row.budgetJson) as Budget) : { ...APP_BUDGET_CAP };
}

export function rowUsage(row: Pick<SessionRow, 'usageJson'>): SessionUsage {
  return row.usageJson ? (JSON.parse(row.usageJson) as SessionUsage) : ZERO_SESSION_USAGE;
}

/** Trước lượt: đã dùng hết (≥ trần) trường nào? Lượt mới tính thêm 1 lượt nên `turns` so `>=`. */
export function exhausted(budget: Budget, usage: Pick<SessionUsage, 'tokens' | 'turns' | 'minutes'>): BudgetBreach | null {
  if (usage.tokens >= budget.tokens) return { field: 'tokens', limit: budget.tokens, used: usage.tokens };
  if (usage.turns >= budget.turns) return { field: 'turns', limit: budget.turns, used: usage.turns };
  if (budget.minutes !== null && usage.minutes >= budget.minutes) return { field: 'minutes', limit: budget.minutes, used: usage.minutes };
  return null;
}

/** Giữa lượt: usage đã ghi + phần của lượt đang chạy vượt trần (>)? */
export function overrun(budget: Budget, usage: Pick<SessionUsage, 'tokens' | 'minutes'>, turnTokens: number, turnMinutes: number): BudgetBreach | null {
  const tokens = usage.tokens + turnTokens;
  if (tokens > budget.tokens) return { field: 'tokens', limit: budget.tokens, used: tokens };
  const minutes = usage.minutes + turnMinutes;
  if (budget.minutes !== null && minutes > budget.minutes) return { field: 'minutes', limit: budget.minutes, used: minutes };
  return null;
}

export function breachMessage(b: BudgetBreach): string {
  return `budget.${b.field}: đã dùng ${Math.round(b.used * 100) / 100} / ${b.limit}`;
}

/** Event `budget_exceeded` (F13 R1) — gọi cùng transaction với chuyển `failed: budget_exceeded` (INV-03). */
export function emitBudgetExceeded(services: KernelServices, emit: Emit, sessionId: string, action: 'ask' | 'fail'): void {
  const row = requireSessionRow(services.db, sessionId);
  const budget = rowBudget(row);
  const usage = rowUsage(row);
  const breach = exhausted(budget, usage);
  emit({
    type: 'budget_exceeded', actor: 'system', sessionId,
    payload: { action, budget, usage: { tokens: usage.tokens, turns: usage.turns, minutes: usage.minutes }, ...(breach ? { field: breach.field } : {}) },
  });
}

function invalid(fieldErrors: Record<string, string>): never {
  throw new ApiFailure(apiError('validation_failed', 'budget không hợp lệ', { fieldErrors }));
}

/**
 * Budget mới khi resume (02 §2.5, F04 R9): từng trường chỉ tăng, không vượt trần app (F02 R6b). `minutes` đang
 * không giới hạn (`null`) thì không đặt được giới hạn mới (sẽ là giảm). Không đổi gì → trả `null`.
 */
export function raiseBudget(cur: Budget, input: BudgetInput): Budget | null {
  const errors: Record<string, string> = {};
  const next: Budget = { ...cur };
  for (const k of ['tokens', 'turns', 'minutes'] as const) {
    const v = input[k];
    if (v === undefined) continue;
    const old = cur[k];
    if (v > APP_BUDGET_CAP[k]) errors[`budget.${k}`] = 'over_cap';
    else if (old === null || v < old) errors[`budget.${k}`] = 'decrease';
    else next[k] = v;
  }
  if (Object.keys(errors).length > 0) invalid(errors);
  return next.tokens === cur.tokens && next.turns === cur.turns && next.minutes === cur.minutes ? null : next;
}

/** Ghi budget mới + `budget_changed {from, to, reason}` (F13 R1) trong transaction của lệnh gọi. */
export function applyBudget(services: KernelServices, emit: Emit, row: SessionRow, next: Budget, reason: 'ask' | 'resume'): void {
  services.db.prepare('UPDATE sessions SET budget_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(next), services.now(), row.id);
  emit({ type: 'budget_changed', actor: 'user', sessionId: row.id, payload: { from: rowBudget(row), to: next, reason } });
}

/** Đăng ký handler command / query của module (README §5). `session.resume` nằm ở kernel/session. */
export function registerBudgetHandlers(_router: KernelRouter): void {}
