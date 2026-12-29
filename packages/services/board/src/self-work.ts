// Việc tự làm (F17 R19): máy giữ thẻ mà không tạo session, người phụ trách tự dán link PR. Lần giữ ghi ở `board_link`, khoá theo mã
// giữ trạm cấp (INV-24). Thẻ dùng agent bắt đầu ở T-17-29.
import { ApiFailure, type ApiInput, apiError } from '@aidev/contracts';
import { linkedStation, type Send } from './edits.ts';
import type { ClaimLink, Links } from './links.ts';
import type { Mirror } from './mirror.ts';
import type { BoardDeps, BoardServices } from './ports.ts';
import { boardFail } from './problems.ts';

export function createSelfWork({ events }: BoardServices, deps: BoardDeps, links: Links, mirror: Mirror, send: Send) {
  /** Gửi bằng mã giữ. Mã hết hiệu lực (người khác đã trả lại thẻ, R26) → máy này thôi giữ, rồi báo lỗi như thường. */
  async function withClaim(link: ClaimLink, call: () => Promise<unknown>): Promise<void> {
    events.assertWritable();
    await call().catch((err: unknown) => {
      if (err instanceof ApiFailure && err.error.reason === 'claim_expired') links.released(link, 'claim_expired');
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
        links.open({ token: claimToken, projectId, cardId });
        emit({ type: 'board_card_claimed', actor: 'user', payload: { projectId, cardId, sessionId: null } });
      });
      return { sessionId: null };
    },

    /** Máy đang giữ gửi mã giữ; máy khác gửi số bản, trạm chỉ cho khi máy giữ đã mất liên lạc (R26). */
    async release({ projectId, cardId, expectedRev, reason }: ApiInput<'board.card.release'>): Promise<void> {
      linkedStation(deps, projectId);
      const link = links.ofCard(cardId);
      if (!link) return void (await send('card.release', { cardId, expectedRev, reason }));
      await withClaim(link, () => send('card.release', { cardId, claimToken: link.token, reason }));
      links.released(link, 'user');
    },

    async setPrLink({ projectId, cardId, prUrl }: ApiInput<'board.card.setPrLink'>): Promise<void> {
      linkedStation(deps, projectId);
      const link = links.ofCard(cardId);
      if (!link) throw boardFail('conflict', 'claim_expired');
      await withClaim(link, () => send('card.submit', { cardId, claimToken: link.token, prUrl, branch: null, commit: null, checks: null }));
      links.close(link.token);
    },
  };
}
