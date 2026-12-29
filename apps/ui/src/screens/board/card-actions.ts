// Nút nào hiện trên thẻ (F17 §5, R9, R19, R21, R26; T-17-23), hàm thuần. Luật chuyển hỏi `checkMove`; trạm vẫn là bên quyết cuối.
import { checkMove, type BoardCard, type CardState, type MoveFacts } from '@aidev/contracts';

/** Người và máy này trên trạm. */
export interface Me {
  memberId: string;
  deviceId: string;
}

export interface CardActionSet {
  start: boolean;
  link: boolean;
  release: boolean;
  review: boolean;
  /** Mình phụ trách thẻ nên phải chờ người khác review. */
  waitsForOther: boolean;
}

export function cardActions({ card, claim }: BoardCard, me: Me | null, facts: { hasOpenSprint: boolean; needsPrLink: boolean }): CardActionSet {
  const can = (to: CardState, move: MoveFacts) => me !== null && checkMove(card, to, me.memberId, move).ok;
  const self = card.mode === 'self';
  return {
    // Việc giao cho agent bắt đầu ở phần nhận việc (T-17-28), không ở đây.
    start: self && can('doing', { hasOpenSprint: facts.hasOpenSprint, claimFree: claim === null }),
    link: (self || facts.needsPrLink) && can('review', { holdsClaim: claim !== null && claim.deviceId === me?.deviceId, prUrl: 'x' }),
    release: card.state === 'doing' && can('ready', { reason: 'x', lostContact: claim === null || claim.lost }),
    review: can('done', { confirmed: true }),
    waitsForOther: card.state === 'review' && me !== null && card.assigneeId === me.memberId,
  };
}
