// kernel/budget — ngân sách session (02 §14.2, INV-09): kiểm trước mỗi lượt agent và sau mỗi `usage`; chạm trần →
// lượt bị dừng, session `failed: budget_exceeded` (resumable) + event `budget_exceeded {action}`; tăng budget qua
// `session.resume({id, budget})` (chỉ tăng, ≤ trần đang đặt) + event `budget_changed`. Cây `fanout` là Phase 4.
// Trần và mặc định chat: `budget` của Settings (F12 R9), đọc lại mỗi lần qua `RuntimeSettings.budget` (T-12-25).
import {
  APP_BUDGET_CAP, ApiFailure, DEFAULT_CHAT_BUDGET, DEFAULT_DECISION_BUDGET, apiError, type Budget, type BudgetInput, type BudgetSettings,
  type DecisionUsageTotals, type SessionUsage,
} from '@aidev/contracts';
import type { Emit } from '@aidev/event-log';
import type { KernelRouter, KernelServices } from '../services.ts';
import { requireSessionRow, ZERO_DECISION_USAGE, ZERO_SESSION_USAGE, type SessionRow } from '../session/repo.ts';
import type { RuntimeSettings } from '../session/runtime.ts';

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

/** Budget đang đặt trong Settings (F12 R9); cổng vắng → giá trị mặc định 02 §14.2. */
export function budgetSettings(settings: RuntimeSettings): Pick<BudgetSettings, 'chat' | 'session'> {
  return settings.budget?.() ?? { chat: DEFAULT_CHAT_BUDGET, session: APP_BUDGET_CAP };
}

/** `v` vượt trần session đang đặt? (`null` = không giới hạn riêng: phút của chat, 02 §14.2). */
export function overCap(v: number | null, cap: number | null): boolean {
  return v !== null && cap !== null && v > cap;
}

/** Có trường nào `over_cap` → kèm `reason: budget_over_cap` (F12 R9, AC-12-07). */
export function budgetInvalid(fieldErrors: Record<string, string>): never {
  const over = Object.values(fieldErrors).includes('over_cap');
  throw new ApiFailure(apiError('validation_failed', 'budget không hợp lệ (02 §14.2)', { ...(over ? { reason: 'budget_over_cap' } : {}), fieldErrors }));
}

/**
 * Budget mới khi resume (02 §2.5, F04 R9): từng trường chỉ tăng, không vượt trần `cap` đang đặt (F12 R9). `minutes`
 * đang không giới hạn (`null`) thì không đặt được giới hạn mới (sẽ là giảm). Trường gửi lại đúng giá trị cũ là không
 * đổi, kể cả khi trần đã hạ xuống dưới nó. Không đổi gì → trả `null`.
 */
export function raiseBudget(cur: Budget, input: BudgetInput, cap: Budget): Budget | null {
  const errors: Record<string, string> = {};
  const next: Budget = { ...cur };
  for (const k of ['tokens', 'turns', 'minutes'] as const) {
    const v = input[k];
    const old = cur[k];
    if (v === undefined || v === old) continue;
    if (overCap(v, cap[k])) errors[`budget.${k}`] = 'over_cap';
    else if (old === null || v < old) errors[`budget.${k}`] = 'decrease';
    else next[k] = v;
  }
  if (Object.keys(errors).length > 0) budgetInvalid(errors);
  return next.tokens === cur.tokens && next.turns === cur.turns && next.minutes === cur.minutes ? null : next;
}

/** Ghi budget mới + `budget_changed {from, to, reason}` (F13 R1) trong transaction của lệnh gọi. */
export function applyBudget(services: KernelServices, emit: Emit, row: SessionRow, next: Budget, reason: 'ask' | 'resume'): void {
  services.db.prepare('UPDATE sessions SET budget_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(next), services.now(), row.id);
  emit({ type: 'budget_changed', actor: 'user', sessionId: row.id, payload: { from: rowBudget(row), to: next, reason } });
}

/**
 * Cộng `usage.decision` (F14 R19), tách khỏi token agent. Đọc và ghi DB đồng bộ, ngay lúc phát sinh chứ không đợi kết quả bước:
 * lượt đang chờ, bước chạy song song, bước bị huỷ và engine khởi động lại đều thấy cùng một số.
 */
export function addDecisionUsage({ db }: KernelServices, sessionId: string, add: Partial<DecisionUsageTotals>): void {
  const usage = rowUsage(requireSessionRow(db, sessionId));
  const cur = usage.decision ?? ZERO_DECISION_USAGE;
  const decision: DecisionUsageTotals = {
    calls: cur.calls + (add.calls ?? 0), inputTokens: cur.inputTokens + (add.inputTokens ?? 0), outputTokens: cur.outputTokens + (add.outputTokens ?? 0),
  };
  db.prepare('UPDATE sessions SET usage_json = ? WHERE id = ?').run(JSON.stringify({ ...usage, decision }), sessionId);
}

/** Session còn lượt gọi decision provider không; chỉ xem, không trừ. */
export function decisionsLeft({ db }: Pick<KernelServices, 'db'>, sessionId: string): boolean {
  const row = requireSessionRow(db, sessionId);
  return (rowUsage(row).decision?.calls ?? 0) < (rowBudget(row).decisions ?? DEFAULT_DECISION_BUDGET).calls;
}

/** Trừ một lần gọi trước khi gọi decision provider; không hoàn lại khi lỗi / huỷ. `memoryCalls` chưa ép (Phase 3). */
export function reserveDecision(services: KernelServices, sessionId: string): 'ok' | 'exhausted' {
  if (!decisionsLeft(services, sessionId)) return 'exhausted';
  addDecisionUsage(services, sessionId, { calls: 1 });
  return 'ok';
}

/** Đăng ký handler command / query của module (README §5). `session.resume` nằm ở kernel/session. */
export function registerBudgetHandlers(_router: KernelRouter): void {}
