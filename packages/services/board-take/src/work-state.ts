// Việc từ thẻ đang ở đâu trên máy này (F17 R13): đếm từ DB, nên còn đúng sau khi mở lại app.
import { countAwaitingApproval, failedStreak, sessionsInState, tokensUsedSince } from '@aidev/kernel';
import type { TakeServices } from './ports.ts';
import type { TakeSnapshot } from './take-rules.ts';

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
      failedStreak: failedStreak(db, ids, resumedAt ?? 0),
      tokensToday: tokensUsedSince(db, ids, at.setHours(0, 0, 0, 0)),
    };
  };
}
