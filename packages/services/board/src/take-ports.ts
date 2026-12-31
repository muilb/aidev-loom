// Hai cổng của `service-board-take` (ADR-024).
import type { AcceptedCards, ReadBoard } from '@aidev/service-board-take';
import type { Accept } from './accept.ts';
import type { Mirror } from './mirror.ts';

export function takePorts(mirror: Mirror, accept: Accept): { read: ReadBoard; accepted: AcceptedCards } {
  return {
    // `app`: máy đọc thì không giành chỗ nghe của bảng người dùng đang mở (T-17-56).
    read: (projectId, why) => (why === 'take' ? mirror.board(projectId, 'app') : Promise.resolve(mirror.last(projectId))),
    accepted: {
      candidates: accept.candidates,
      async lookup(projectId, cards) {
        const planFor = await accept.plans(projectId, cards);
        const state = await accept.states(projectId, cards.map((card) => ({ card, claim: null })), planFor);
        return (card) => {
          const plan = planFor(card);
          return { accepted: state.get(card.id)?.accept === 'accepted', blocked: plan?.blocked ?? null, agentReady: plan?.agentReady === true, pr: accept.prBlock(card, plan) };
        };
      },
    },
  };
}
