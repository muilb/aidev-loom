// Lần giữ thẻ của máy này ở `board_link` (F17 §6, INV-24), khoá theo mã giữ trạm cấp. Mỗi thẻ tối đa một dòng còn mở; dòng đã đóng giữ
// lại để lần sửa sau tìm được session trước (R23).
import type { DomainEventPayloads } from '@aidev/contracts';
import type { ClaimServices, Returned } from './ports.ts';

/** Dòng là một lần giữ, không phải lần xin giữ chưa rõ kết quả (`claim.ts`). */
export const IS_CLAIM = '(asking_mark IS NULL)';

export interface ClaimLink {
  token: string;
  projectId: string;
  cardId: string;
  sessionId: string | null;
}
type ReleaseCause = DomainEventPayloads['board_card_released']['cause'];
const FIELDS = 'claim_token AS token, project_id AS projectId, card_id AS cardId, session_id AS sessionId';

export function createLinks({ db, events, now }: Omit<ClaimServices, 'bus'>, returned: Returned) {
  const close = (token: string): void => void db.prepare('UPDATE board_link SET closed_at = ? WHERE claim_token = ? AND closed_at IS NULL').run(now(), token);
  return {
    close,
    /** Lần giữ còn mở của một thẻ. */
    ofCard: (cardId: string): ClaimLink | undefined =>
      db.prepare(`SELECT ${FIELDS} FROM board_link WHERE card_id = ? AND closed_at IS NULL`).get<ClaimLink>(cardId),
    ofToken: (token: string): ClaimLink | undefined =>
      db.prepare(`SELECT ${FIELDS} FROM board_link WHERE claim_token = ? AND closed_at IS NULL`).get<ClaimLink>(token),
    ofSession: (sessionId: string): ClaimLink | undefined =>
      db.prepare(`SELECT ${FIELDS} FROM board_link WHERE session_id = ? AND closed_at IS NULL`).get<ClaimLink>(sessionId),
    /** Session đã thuộc một lần giữ, kể cả lần đã đóng. */
    hasSession: (sessionId: string): boolean => db.prepare('SELECT 1 FROM board_link WHERE session_id = ?').get(sessionId) !== undefined,
    /** Thẻ của session và sprint của thẻ lúc bắt đầu, kể cả khi đã thôi giữ (R50). */
    cardOf: (sessionId: string): { cardId: string; sprintId: string | null } | null =>
      db.prepare(`SELECT card_id AS cardId, sprint_id AS sprintId FROM board_link WHERE session_id = ? AND ${IS_CLAIM} ORDER BY created_at DESC LIMIT 1`).get<{ cardId: string; sprintId: string | null }>(sessionId) ?? null,
    /** Mọi lần giữ còn mở. */
    opened: (): ClaimLink[] => db.prepare(`SELECT ${FIELDS} FROM board_link WHERE closed_at IS NULL`).all<ClaimLink>(),
    /** Gọi trong transaction của bên gọi. `sprintId`: sprint của thẻ lúc này, để ghi nhớ của session vào đúng sprint đó dù nó đã đóng (R50). */
    open({ token, projectId, cardId, sprintId = null }: Omit<ClaimLink, 'sessionId'> & { sprintId?: string | null }): void {
      // Lần giữ cũ của máy này đã hết hiệu lực khi trạm cấp mã mới.
      db.prepare('UPDATE board_link SET closed_at = ? WHERE card_id = ? AND closed_at IS NULL').run(now(), cardId);
      db.prepare(`INSERT INTO board_link (claim_token, session_id, project_id, card_id, attempt, created_at, sprint_id)
        SELECT ?, NULL, ?, ?, coalesce(max(attempt), 0) + 1, ?, ? FROM board_link WHERE card_id = ? AND ${IS_CLAIM}`).run(token, projectId, cardId, now(), sprintId, cardId);
    },
    started: (token: string, sessionId: string): void => void db.prepare('UPDATE board_link SET session_id = ? WHERE claim_token = ?').run(sessionId, token),
    released({ token, projectId, cardId, sessionId }: ClaimLink, cause: ReleaseCause): void {
      events.transact((emit) => {
        const at = cause === 'claim_expired' ? db.prepare('SELECT created_at AS at FROM board_link WHERE claim_token = ?').get<{ at: number }>(token)?.at : undefined;
        close(token);
        // App tự trả vì không tạo được session thì lần nhận vẫn còn (R15).
        if (cause !== 'session_not_created') returned(cardId, at);
        emit({ type: 'board_card_released', actor: cause === 'user' ? 'user' : 'system', payload: { projectId, cardId, sessionId, cause } });
      });
    },
  };
}
export type Links = ReturnType<typeof createLinks>;
