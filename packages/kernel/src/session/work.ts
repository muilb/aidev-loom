// Đếm việc của một nhóm session cho bên ngoài lõi (F17 R13, R17): dịch vụ đưa mã session của mình vào, không đọc thẳng bảng của lõi.
import { type ApprovalKind, budgetTokens, type Db, type DomainEventPayloads, type SessionState } from '@aidev/contracts';

const IN_IDS = '(SELECT value FROM json_each(?))';
const list = (items: readonly string[]): string => JSON.stringify(items);

/** Session trong `ids` đang ở một trong các trạng thái đã cho. */
export function sessionsInState(db: Db, ids: readonly string[], states: readonly SessionState[]): string[] {
  return db.prepare(`SELECT id FROM sessions WHERE id IN ${IN_IDS} AND state IN ${IN_IDS}`).all<{ id: string }>(list(ids), list(states)).map((r) => r.id);
}

/** Số session trong `ids` đang đợi người dùng duyệt. */
export function countAwaitingApproval(db: Db, ids: readonly string[]): number {
  return db.prepare(`SELECT count(*) AS n FROM sessions s WHERE id IN ${IN_IDS} AND state = 'waiting'
    AND EXISTS (SELECT 1 FROM approvals a WHERE a.session_id = s.id AND a.state = 'pending')`).get<{ n: number }>(list(ids))?.n ?? 0;
}

/** Token các session trong `ids` dùng từ `since`, tính như ngân sách (02 §14.2). */
export function tokensUsedSince(db: Db, ids: readonly string[], since: number): number {
  const used = db.prepare(`SELECT coalesce(sum(t.input_tokens), 0) AS input, coalesce(sum(t.output_tokens), 0) AS output, coalesce(sum(t.cache_read), 0) AS cacheRead,
      0 AS cacheWrite FROM agent_turns t JOIN step_runs r ON r.id = t.step_run_id WHERE r.session_id IN ${IN_IDS} AND t.started_at >= ?`)
    .get<Parameters<typeof budgetTokens>[0]>(list(ids), since);
  return used ? budgetTokens(used) : 0;
}

/** Đọc tối đa chừng này event khi đếm việc lỗi liên tiếp (INV-11). */
const RECENT = 500;
const CHANGES: ApprovalKind = 'changes';
const NOT_CREATED: DomainEventPayloads['board_card_released']['cause'] = 'session_not_created';

/**
 * Số việc từ thẻ bị lỗi sau `since`, kể từ lần gần nhất một việc tới bước duyệt thay đổi. Không tạo được session cũng là một việc lỗi: thẻ
 * đã trả lại còn nguyên lần nhận, không đếm thì máy lấy lại chính thẻ đó mãi. Tắt app giữa chừng (`interrupted`) không phải việc lỗi.
 */
export function failedStreak(db: Db, ids: readonly string[], since: number): number {
  const rows = db.prepare(`SELECT failed FROM (
      SELECT id, type = 'session_state' AS failed FROM events WHERE session_id IN ${IN_IDS} AND ts > ? AND (
        (type = 'session_state' AND payload_json ->> 'to' = 'failed' AND coalesce(payload_json ->> 'reason', '') <> 'interrupted')
        OR (type = 'approval_requested' AND payload_json ->> 'kind' = ?))
      UNION ALL SELECT id, 1 FROM events WHERE session_id IS NULL AND type = 'board_card_released' AND ts > ? AND payload_json ->> 'cause' = ?
    ) ORDER BY id DESC LIMIT ${RECENT}`).all<{ failed: number }>(list(ids), since, CHANGES, since, NOT_CREATED);
  const reached = rows.findIndex((r) => r.failed === 0);
  return reached < 0 ? rows.length : reached;
}
