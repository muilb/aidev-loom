// Việc từ thẻ đang ở đâu trên máy này (F17 R13): đếm từ DB, nên còn đúng sau khi mở lại app.
import type { DomainEventPayloads } from '@aidev/contracts';
import { countAwaitingApproval, failedStreak, sessionsInState, tokensUsedSince } from '@aidev/kernel';
import type { TakeServices } from './ports.ts';
import type { TakeSnapshot } from './take-rules.ts';

/** Không tạo được session cũng là một việc lỗi: thẻ đã trả lại còn nguyên lần nhận, không đếm thì máy lấy lại chính thẻ đó mãi. */
const NOT_CREATED = { type: 'board_card_released', cause: 'session_not_created' satisfies DomainEventPayloads['board_card_released']['cause'] } as const;

/** Mọi session đã tạo từ thẻ. */
export const linkedSessions = ({ db }: Pick<TakeServices, 'db'>): string[] =>
  db.prepare('SELECT DISTINCT session_id AS id FROM board_link WHERE session_id IS NOT NULL').all<{ id: string }>().map((r) => r.id);

export function createWorkState({ db }: Pick<TakeServices, 'db'>) {
  return (now: number, resumedAt: number | null): Pick<TakeSnapshot, 'clock' | 'sessions' | 'approvals' | 'failedStreak' | 'tokensToday'> => {
    const ids = linkedSessions({ db });
    const at = new Date(now);
    const two = (n: number): string => String(n).padStart(2, '0');
    return {
      clock: `${two(at.getHours())}:${two(at.getMinutes())}`,
      sessions: sessionsInState(db, ids, ['queued', 'running']).length,
      approvals: countAwaitingApproval(db, ids),
      failedStreak: failedStreak(db, ids, resumedAt ?? 0, NOT_CREATED),
      tokensToday: tokensUsedSince(db, ids, at.setHours(0, 0, 0, 0)),
    };
  };
}
