// "Bắt đầu" thẻ dùng agent (F17 R6, R7, R15, R16; INV-21, INV-22, INV-24): so đúng bản đã nhận, xin trạm giữ thẻ, rồi mới tạo
// session. Tạo session lỗi thì trả thẻ lại kèm lý do.
import { ApiFailure, apiError, type ApiInput, type BoardCard, type BoardSnapshot, type Card, cardAgentRequest, cardTokens, checkMove } from '@aidev/contracts';
import type { Claim, Claims, Links, Outbox, Track } from '@aidev/service-board-claims';
import { boardFail, refusedMove } from '@aidev/service-station-link';
import type { Accept, AcceptedWork } from './accept.ts';
import type { BoardDeps, BoardServices, NewSession } from './ports.ts';
import type { Returned } from './returned.ts';

interface Parts {
  links: Links;
  accept: Accept;
  outbox: Outbox;
  claims: Claims;
  track: Track;
  returned: Returned;
}

/** Chỉ mã lỗi: chữ này hiện cho cả nhóm, còn thông điệp lỗi có thể chứa đường dẫn hay chữ của repo. */
const releaseReason = (err: unknown): string => `App không tạo được session (${err instanceof ApiFailure ? (err.error.reason ?? err.error.code) : 'internal'})`;

export function createStart({ events }: BoardServices, deps: BoardDeps, { links, accept, outbox, claims, track, returned }: Parts) {
  /** Lần nhận còn đúng, và workflow vẫn chạy được trên máy này. */
  async function acceptedWork(projectId: string, b: BoardSnapshot, found: BoardCard): Promise<AcceptedWork> {
    const { card, claim } = found;
    const work = await accept.current(projectId, found);
    // Việc nhận kiểm riêng ở dưới, vì còn cần biết workflow có bị chặn không.
    const facts = { hasOpenSprint: b.sprints.some((s) => s.state === 'open'), claimFree: claim === null, accepted: true };
    const move = checkMove(card, 'doing', deps.settings.get().joined?.memberId ?? '', facts);
    if (!move.ok) throw refusedMove(move.refusal);
    if (work === null) throw refusedMove('not_accepted');
    if (work.blocked !== null) throw boardFail('conflict', 'not_accepted', { blocked: work.blocked });
    if (work.prBlock !== null) throw boardFail('conflict', work.prBlock);
    // Chắc chắn không tạo được session thì báo ngay, không giữ thẻ rồi trả lại. Lần sửa tách từ session trước thì `session.fork` tự kiểm ở bản của nó.
    if (!work.agentReady && work.forkFrom === null) throw new ApiFailure(apiError('validation_failed', 'Máy này thiếu agent cho một bước của workflow', { reason: 'agent_unavailable' }));
    return work;
  }

  function sessionInput(projectId: string, card: Card, work: AcceptedWork): NewSession {
    const tokens = card.size && cardTokens(card.size, deps.sessions.tokenCap());
    if (tokens === null) throw refusedMove('not_ready');
    return {
      projectId, workflowId: card.workflow, title: card.title, request: cardAgentRequest(card, { fromBase: work.fromBase }),
      params: work.params, budget: { tokens }, expectedWorkflow: work.workflow,
    };
  }

  function giveBack({ token, settle }: Claim, projectId: string, cardId: string, err: unknown): void {
    events.transact(() => {
      settle();
      const link = links.ofToken(token);
      // Mã giữ đã hết hiệu lực hoặc máy đã rời trạm trong lúc chờ: không còn gì để trả.
      if (!link) return;
      outbox.enqueue('card.release', { cardId, claimToken: token, reason: releaseReason(err) });
      links.released({ token, projectId, cardId, sessionId: null }, 'session_not_created');
    });
  }

  /** `found`: bản thẻ mà bên gọi đã so số bản. */
  return async function start(at: ApiInput<'board.card.start'>, found: BoardCard, b: BoardSnapshot, by: Starter): Promise<{ sessionId: string }> {
    const { projectId, cardId } = at;
    const work = await acceptedWork(projectId, b, found);
    const input = sessionInput(projectId, found.card, work);
    // Số bản này là bản đã so ở trên: thẻ vừa bị sửa thì trạm từ chối, nên agent không bao giờ nhận chữ chưa được nhận.
    const claim = await claims.take(at, input.request ?? '', () => returned(projectId, cardId, b.epoch));
    const { token } = claim;
    links.open({ token, projectId, cardId, sprintId: found.card.sprintId });
    let sessionId: string;
    try {
      sessionId = await deps.sessions.create(input, work.forkFrom, work.continues);
    } catch (err) {
      giveBack(claim, projectId, cardId, err);
      throw err;
    }
    events.transact((emit) => {
      links.started(token, sessionId);
      claim.settle();
      emit({ type: 'board_card_claimed', actor: by, payload: { projectId, cardId, sessionId } });
    });
    // Session có thể đã chạy vài bước trước khi biết nó thuộc thẻ nào.
    track.follow(sessionId);
    return { sessionId };
  };
}
export type Starter = 'user' | 'system';
export type StartAgent = ReturnType<typeof createStart>;
