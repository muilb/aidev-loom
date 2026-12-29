// Việc từ thẻ đang ở đâu trên máy này (F17 R13): đếm từ DB, nên còn đúng sau khi mở lại app.
import { type ApprovalKind, budgetTokens, type RELEASE_CAUSES } from '@aidev/contracts';
import type { BoardServices } from './ports.ts';
import type { TakeSnapshot } from './take-rules.ts';

/** Mọi session đã tạo từ thẻ. */
const LINKED = 'SELECT session_id FROM board_link WHERE session_id IS NOT NULL';
/** Đọc tối đa chừng này event khi đếm việc lỗi liên tiếp (INV-11). */
const RECENT = 500;
const CHANGES: ApprovalKind = 'changes';
const NOT_CREATED: (typeof RELEASE_CAUSES)[number] = 'session_not_created';

export function createWorkState({ db }: Pick<BoardServices, 'db'>) {
  const count = (sql: string, ...params: unknown[]): number => db.prepare(sql).get<{ n: number }>(...params)?.n ?? 0;

  /**
   * Số việc lỗi kể từ lần gần nhất một việc tới bước duyệt thay đổi. Không tạo được session cũng là một việc lỗi: thẻ đã trả lại
   * còn nguyên lần nhận, không đếm thì máy lấy lại chính thẻ đó mãi. Tắt app giữa chừng (`interrupted`) không phải việc lỗi.
   */
  function failedStreak(since: number): number {
    const rows = db.prepare(`SELECT failed FROM (
        SELECT id, type = 'session_state' AS failed FROM events WHERE session_id IN (${LINKED}) AND ts > ? AND (
          (type = 'session_state' AND payload_json ->> 'to' = 'failed' AND coalesce(payload_json ->> 'reason', '') <> 'interrupted')
          OR (type = 'approval_requested' AND payload_json ->> 'kind' = ?))
        UNION ALL SELECT id, 1 FROM events WHERE session_id IS NULL AND type = 'board_card_released' AND ts > ? AND payload_json ->> 'cause' = ?
      ) ORDER BY id DESC LIMIT ${RECENT}`).all<{ failed: number }>(since, CHANGES, since, NOT_CREATED);
    const reached = rows.findIndex((r) => r.failed === 0);
    return reached < 0 ? rows.length : reached;
  }

  function tokensSince(from: number): number {
    const used = db.prepare(`SELECT coalesce(sum(t.input_tokens), 0) AS input, coalesce(sum(t.output_tokens), 0) AS output, coalesce(sum(t.cache_read), 0) AS cacheRead,
        0 AS cacheWrite FROM agent_turns t JOIN step_runs r ON r.id = t.step_run_id WHERE r.session_id IN (${LINKED}) AND t.started_at >= ?`)
      .get<Parameters<typeof budgetTokens>[0]>(from);
    return used ? budgetTokens(used) : 0;
  }

  return (now: number, resumedAt: number | null): Pick<TakeSnapshot, 'clock' | 'sessions' | 'approvals' | 'failedStreak' | 'tokensToday'> => {
    const at = new Date(now);
    const two = (n: number): string => String(n).padStart(2, '0');
    return {
      clock: `${two(at.getHours())}:${two(at.getMinutes())}`,
      sessions: count(`SELECT count(*) AS n FROM sessions WHERE id IN (${LINKED}) AND state IN ('queued', 'running')`),
      approvals: count(`SELECT count(*) AS n FROM sessions s WHERE id IN (${LINKED}) AND state = 'waiting' AND EXISTS (SELECT 1 FROM approvals a WHERE a.session_id = s.id AND a.state = 'pending')`),
      failedStreak: failedStreak(resumedAt ?? 0),
      tokensToday: tokensSince(at.setHours(0, 0, 0, 0)),
    };
  };
}
export type WorkState = ReturnType<typeof createWorkState>;
