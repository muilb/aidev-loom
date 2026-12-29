// Việc tự làm (F17 R19): máy giữ thẻ mà không tạo session, người phụ trách tự dán link PR. Lần giữ ghi ở `board_link`, khoá theo mã
// giữ trạm cấp (INV-24). Thẻ dùng agent bắt đầu ở T-17-29.
import { ApiFailure, type ApiInput, apiError, type DomainEventPayloads } from '@aidev/contracts';
import { linkedStation, type Send } from './edits.ts';
import type { Mirror } from './mirror.ts';
import type { BoardDeps, BoardServices } from './ports.ts';
import { boardFail } from './problems.ts';

interface OpenLink {
  token: string;
  sessionId: string | null;
}
type ReleaseCause = DomainEventPayloads['board_card_released']['cause'];

export function createSelfWork({ db, events, now }: BoardServices, deps: BoardDeps, mirror: Mirror, send: Send) {
  const openLink = (cardId: string): OpenLink | undefined =>
    db.prepare('SELECT claim_token AS token, session_id AS sessionId FROM board_link WHERE card_id = ? AND closed_at IS NULL').get<OpenLink>(cardId);
  const closeLink = (cardId: string): void => void db.prepare('UPDATE board_link SET closed_at = ? WHERE card_id = ? AND closed_at IS NULL').run(now(), cardId);
  const released = (projectId: string, cardId: string, { sessionId }: OpenLink, cause: ReleaseCause): void =>
    events.transact((emit) => {
      closeLink(cardId);
      emit({ type: 'board_card_released', actor: cause === 'user' ? 'user' : 'system', payload: { projectId, cardId, sessionId, cause } });
    });

  /** Gửi bằng mã giữ. Mã hết hiệu lực (người khác đã trả lại thẻ, R26) → máy này thôi giữ, rồi báo lỗi như thường. */
  async function withClaim(projectId: string, cardId: string, link: OpenLink, call: () => Promise<unknown>): Promise<void> {
    events.assertWritable();
    await call().catch((err: unknown) => {
      if (err instanceof ApiFailure && err.error.reason === 'claim_expired') released(projectId, cardId, link, 'claim_expired');
      throw err;
    });
  }

  return {
    async start({ projectId, cardId, expectedRev }: ApiInput<'board.card.start'>): Promise<{ sessionId: null }> {
      linkedStation(deps, projectId);
      const card = (await mirror.board(projectId))?.cards.find((c) => c.card.id === cardId)?.card;
      if (!card) throw new ApiFailure(apiError('not_found', 'Không có thẻ', { reason: 'card_not_found' }));
      // Cách làm có thể vừa đổi: chỉ giữ thẻ khi đang thấy đúng bản người dùng bấm.
      if (card.rev !== expectedRev) throw boardFail('conflict', 'card_changed');
      if (card.mode !== 'self') throw new ApiFailure(apiError('unsupported', 'Chưa chạy được thẻ dùng agent', { reason: 'not_configured' }));
      events.assertWritable();
      const { claimToken } = await send('card.claim', { cardId, expectedRev });
      if (claimToken === undefined) throw new ApiFailure(apiError('internal', 'Trạm trả lời không đúng', { reason: 'station_reply' }));
      events.transact((emit) => {
        // Lần giữ cũ của máy này đã hết hiệu lực khi trạm cấp mã mới.
        closeLink(cardId);
        db.prepare(`INSERT INTO board_link (claim_token, session_id, project_id, card_id, attempt, created_at)
          SELECT ?, NULL, ?, ?, coalesce(max(attempt), 0) + 1, ? FROM board_link WHERE card_id = ?`).run(claimToken, projectId, cardId, now(), cardId);
        emit({ type: 'board_card_claimed', actor: 'user', payload: { projectId, cardId, sessionId: null } });
      });
      return { sessionId: null };
    },

    /** Máy đang giữ gửi mã giữ; máy khác gửi số bản, trạm chỉ cho khi máy giữ đã mất liên lạc (R26). */
    async release({ projectId, cardId, expectedRev, reason }: ApiInput<'board.card.release'>): Promise<void> {
      linkedStation(deps, projectId);
      const link = openLink(cardId);
      if (!link) return void (await send('card.release', { cardId, expectedRev, reason }));
      await withClaim(projectId, cardId, link, () => send('card.release', { cardId, claimToken: link.token, reason }));
      released(projectId, cardId, link, 'user');
    },

    async setPrLink({ projectId, cardId, prUrl }: ApiInput<'board.card.setPrLink'>): Promise<void> {
      linkedStation(deps, projectId);
      const link = openLink(cardId);
      if (!link) throw boardFail('conflict', 'claim_expired');
      await withClaim(projectId, cardId, link, () => send('card.submit', { cardId, claimToken: link.token, prUrl, branch: null, commit: null, checks: null }));
      closeLink(cardId);
    },
  };
}
