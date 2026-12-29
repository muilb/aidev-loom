// Lần giữ thẻ của máy này ở `board_link` (F17 §6, INV-24), khoá theo mã giữ trạm cấp. Mỗi thẻ tối đa một dòng còn mở; dòng đã đóng giữ
// lại để lần sửa sau tìm được session trước (R23).
import type { DomainEventPayloads } from '@aidev/contracts';
import type { BoardServices } from './ports.ts';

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

export function createLinks({ db, events, now }: Omit<BoardServices, 'bus'>) {
  /** Có người trả lại thẻ thì lần nhận hết hiệu lực (R11): máy chỉ chạy tiếp khi người phụ trách nhận lại. */
  const forget = (cardId: string): boolean => db.prepare('DELETE FROM board_accept WHERE card_id = ?').run(cardId).changes > 0;
  const close = (token: string): void => void db.prepare('UPDATE board_link SET closed_at = ? WHERE claim_token = ? AND closed_at IS NULL').run(now(), token);
  return {
    close, forget,
    /** Lần giữ còn mở của một thẻ. */
    ofCard: (cardId: string): ClaimLink | undefined =>
      db.prepare(`SELECT ${FIELDS} FROM board_link WHERE card_id = ? AND closed_at IS NULL`).get<ClaimLink>(cardId),
    ofToken: (token: string): ClaimLink | undefined =>
      db.prepare(`SELECT ${FIELDS} FROM board_link WHERE claim_token = ? AND closed_at IS NULL`).get<ClaimLink>(token),
    ofSession: (sessionId: string): ClaimLink | undefined =>
      db.prepare(`SELECT ${FIELDS} FROM board_link WHERE session_id = ? AND closed_at IS NULL`).get<ClaimLink>(sessionId),
    /** Session đã thuộc một lần giữ, kể cả lần đã đóng. */
    hasSession: (sessionId: string): boolean => db.prepare('SELECT 1 FROM board_link WHERE session_id = ?').get(sessionId) !== undefined,
    /** Mọi lần giữ còn mở. */
    opened: (): ClaimLink[] => db.prepare(`SELECT ${FIELDS} FROM board_link WHERE closed_at IS NULL`).all<ClaimLink>(),
    /** Gọi trong transaction của bên gọi. */
    open({ token, projectId, cardId }: Omit<ClaimLink, 'sessionId'>): void {
      // Lần giữ cũ của máy này đã hết hiệu lực khi trạm cấp mã mới.
      db.prepare('UPDATE board_link SET closed_at = ? WHERE card_id = ? AND closed_at IS NULL').run(now(), cardId);
      db.prepare(`INSERT INTO board_link (claim_token, session_id, project_id, card_id, attempt, created_at)
        SELECT ?, NULL, ?, ?, coalesce(max(attempt), 0) + 1, ? FROM board_link WHERE card_id = ? AND ${IS_CLAIM}`).run(token, projectId, cardId, now(), cardId);
    },
    started: (token: string, sessionId: string): void => void db.prepare('UPDATE board_link SET session_id = ? WHERE claim_token = ?').run(sessionId, token),
    released({ token, projectId, cardId, sessionId }: ClaimLink, cause: ReleaseCause): void {
      events.transact((emit) => {
        close(token);
        // App tự trả vì không tạo được session thì lần nhận vẫn còn (R15).
        if (cause !== 'session_not_created') forget(cardId);
        emit({ type: 'board_card_released', actor: cause === 'user' ? 'user' : 'system', payload: { projectId, cardId, sessionId, cause } });
      });
    },
  };
}
export type Links = ReturnType<typeof createLinks>;
