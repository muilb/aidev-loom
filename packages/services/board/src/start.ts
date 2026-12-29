// "Bắt đầu" thẻ dùng agent (F17 R6, R7, R15, R16; INV-21, INV-22, INV-24): so đúng bản đã nhận, xin trạm giữ thẻ, rồi mới tạo
// session. Tạo session lỗi thì trả thẻ lại kèm lý do.
import { ApiFailure, type ApiInput, apiError, type BoardCard, type BoardSnapshot, type Card, cardAgentRequest, cardTokens, checkMove } from '@aidev/contracts';
import { boardFail, refusedMove } from '@aidev/service-station-link';
import type { Accept, AcceptedWork } from './accept.ts';
import type { Claim, Claims } from './claim.ts';
import type { Links } from './links.ts';
import type { Outbox } from './outbox.ts';
import type { BoardDeps, BoardServices, NewSession } from './ports.ts';
import type { Track } from './track.ts';

interface Parts {
  links: Links;
  accept: Accept;
  outbox: Outbox;
  claims: Claims;
  track: Track;
}

/** Chỉ mã lỗi: chữ này hiện cho cả nhóm, còn thông điệp lỗi có thể chứa đường dẫn hay chữ của repo. */
const releaseReason = (err: unknown): string => `App không tạo được session (${err instanceof ApiFailure ? (err.error.reason ?? err.error.code) : 'internal'})`;

export function createStart({ events }: BoardServices, deps: BoardDeps, { links, accept, outbox, claims, track }: Parts) {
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
    // Lần sửa có session trước thì phải tách từ commit cuối của nó (R23).
    if (card.rework.length > 0 && !work.fromBase) throw new ApiFailure(apiError('unsupported', 'Chưa chạy được lần sửa', { reason: 'not_configured' }));
    return work;
  }

  async function sessionInput(projectId: string, card: Card, work: AcceptedWork): Promise<NewSession> {
    const tokens = card.size && cardTokens(card.size, deps.sessions.tokenCap());
    if (tokens === null) throw refusedMove('not_ready');
    const approvePlan = card.size === 'M' && (await deps.sessions.hasPlanApproval(projectId, card.workflow));
    return {
      projectId, workflowId: card.workflow, title: card.title, request: cardAgentRequest(card, { fromBase: work.fromBase }),
      params: approvePlan ? { approvePlan: true } : {}, budget: { tokens }, expectedWorkflow: work.workflow,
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
    const input = await sessionInput(projectId, found.card, await acceptedWork(projectId, b, found));
    // Số bản này là bản đã so ở trên: thẻ vừa bị sửa thì trạm từ chối, nên agent không bao giờ nhận chữ chưa được nhận.
    const claim = await claims.take(at, input.request ?? '');
    const { token } = claim;
    links.open({ token, projectId, cardId });
    let sessionId: string;
    try {
      sessionId = await deps.sessions.create(input);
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
