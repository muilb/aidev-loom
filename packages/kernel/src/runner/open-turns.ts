// Sổ các lượt đang chạy của một step run (T-07-21): bước `review` với `parallel: true` mở nhiều lượt cùng lúc. Lượt chỉ vào `agent_turns`
// lúc kết thúc, nên số thứ tự và budget phải tính cả lượt đang chạy. Không có lượt nào khác đang chạy thì mọi số như khi chỉ đọc DB.
import { budgetTokens, type AgentEvent } from '@aidev/contracts';
import { exhausted, overrun, rowBudget, rowUsage, type BudgetBreach } from '../budget/index.ts';
import type { KernelServices } from '../services.ts';
import { requireSessionRow } from '../session/repo.ts';
import { nextTurn } from './turn-record.ts';

export interface OpenTurn {
  readonly turn: number;
  readonly startedAt: number;
  /** Token của các lần gọi model đã báo. */
  tokens: number;
  /** Usage của lượt này đẩy session vượt trần (02 §14.2, INV-09). */
  breach: BudgetBreach | null;
}

export interface OpenTurns {
  /** Trước khi mở lượt: trần nào đã hết, coi mỗi lượt đang chạy là một lượt đã dùng. */
  spent(): BudgetBreach | null;
  /** Số của lượt sắp mở. Từ đây tới `open` không được `await`: hai lượt sẽ cùng số. */
  next(): number;
  open(startedAt: number): OpenTurn;
  /** Sau mỗi `usage {call}`: tổng đã ghi và mọi lượt đang chạy vượt trần → true một lần, lượt này phải dừng. */
  spend(t: OpenTurn, e: AgentEvent): boolean;
  /** Lượt đã ghi vào DB (gọi ngay sau đó, không `await` xen giữa) hoặc bỏ. */
  close(t: OpenTurn): void;
}

export function openTurns(services: KernelServices, sessionId: string, stepRunId: string): OpenTurns {
  const running = new Set<OpenTurn>();
  const now = (): { tokens: number; minutes: number } => {
    const at = running.size > 0 ? services.now() : 0;
    return [...running].reduce((sum, t) => ({ tokens: sum.tokens + t.tokens, minutes: sum.minutes + (at - t.startedAt) / 60_000 }), { tokens: 0, minutes: 0 });
  };
  const next = (): number => nextTurn(services.db, stepRunId) + running.size;
  return {
    next,
    spent() {
      const row = requireSessionRow(services.db, sessionId);
      const usage = rowUsage(row);
      const { tokens, minutes } = now();
      return exhausted(rowBudget(row), { tokens: usage.tokens + tokens, turns: usage.turns + running.size, minutes: usage.minutes + minutes });
    },
    open(startedAt) {
      const t: OpenTurn = { turn: next(), startedAt, tokens: 0, breach: null };
      running.add(t);
      return t;
    },
    spend(t, e) {
      if (t.breach || e.type !== 'usage' || e.scope !== 'call') return false;
      t.tokens += budgetTokens(e);
      const row = requireSessionRow(services.db, sessionId);
      const { tokens, minutes } = now();
      t.breach = overrun(rowBudget(row), rowUsage(row), tokens, minutes);
      return t.breach !== null;
    },
    close: (t) => void running.delete(t),
  };
}
