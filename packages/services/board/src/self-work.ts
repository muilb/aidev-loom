// Việc tự làm (F17 R19): máy giữ thẻ mà không tạo session, người phụ trách tự dán link PR. Lần giữ ghi ở `board_link`, khoá theo mã
// giữ trạm cấp (INV-24). Thẻ dùng agent đi tiếp ở `start.ts`.
import { ApiFailure, type ApiInput, apiError } from '@aidev/contracts';
import type { ClaimLink, Claims, Links, Track } from '@aidev/service-board-claims';
import { boardFail } from '@aidev/service-station-link';
import { linkedStation, type Send } from './edits.ts';
import type { Mirror } from './mirror.ts';
import type { BoardDeps, BoardServices } from './ports.ts';
import type { StartAgent, Starter } from './start.ts';

interface Parts {
  links: Links;
  mirror: Mirror;
  send: Send;
  claims: Claims;
  startAgent: StartAgent;
  track: Track;
  forgetAccept(cardId: string): boolean;
  /** Trạng thái của thẻ trên máy này vừa đổi mà không có event. */
  changed(projectId: string, cardId: string): void;
}

export function createSelfWork({ events }: BoardServices, deps: BoardDeps, { links, mirror, send, claims, startAgent, track, forgetAccept, changed }: Parts) {
  /** Gửi bằng mã giữ. Mã hết hiệu lực (người khác đã trả lại thẻ, R26) → máy này thôi giữ, rồi báo lỗi như thường. */
  async function withClaim(link: ClaimLink, call: () => Promise<unknown>): Promise<void> {
    events.assertWritable();
    await call().catch((err: unknown) => {
      if (err instanceof ApiFailure && err.error.reason === 'claim_expired') links.released(link, 'claim_expired');
      throw err;
    });
  }

  return {
    /** `by`: người dùng bấm, hay máy tự lấy thẻ (F13 R2). */
    async start(input: ApiInput<'board.card.start'>, by: Starter = 'user'): Promise<{ sessionId: string | null }> {
      const { projectId, cardId, expectedRev } = input;
      linkedStation(deps, projectId);
      const b = await mirror.current(projectId, by === 'system' ? 'app' : 'user');
      const found = b?.cards.find((c) => c.card.id === cardId);
      if (!b || !found) throw new ApiFailure(apiError('not_found', 'Không có thẻ', { reason: 'card_not_found' }));
      // Cách làm có thể vừa đổi: chỉ giữ thẻ khi đang thấy đúng bản người dùng bấm.
      if (found.card.rev !== expectedRev) throw boardFail('conflict', 'card_changed');
      if (found.card.mode === 'agent') return startAgent(input, found, b, by);
      const { token, settle } = await claims.take(input, null);
      events.transact((emit) => {
        links.open({ token, projectId, cardId });
        settle();
        emit({ type: 'board_card_claimed', actor: by, payload: { projectId, cardId, sessionId: null } });
      });
      return { sessionId: null };
    },

    /** Máy đang giữ gửi mã giữ; máy khác gửi số bản, trạm chỉ cho khi máy giữ đã mất liên lạc (R26). */
    async release({ projectId, cardId, expectedRev, reason }: ApiInput<'board.card.release'>): Promise<void> {
      linkedStation(deps, projectId);
      const link = links.ofCard(cardId);
      if (!link) {
        await send('card.release', { cardId, expectedRev, reason });
        if (forgetAccept(cardId)) changed(projectId, cardId);
        return;
      }
      await withClaim(link, () => send('card.release', { cardId, claimToken: link.token, reason }));
      links.released(link, 'user');
    },

    async setPrLink({ projectId, cardId, prUrl }: ApiInput<'board.card.setPrLink'>): Promise<void> {
      linkedStation(deps, projectId);
      const link = links.ofCard(cardId);
      if (!link) throw boardFail('conflict', 'claim_expired');
      await withClaim(link, () => send('card.submit', { cardId, claimToken: link.token, prUrl, ...track.work(link.sessionId) }));
      links.close(link.token);
    },
  };
}
