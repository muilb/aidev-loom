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
  /** "Nhờ AI review" (R21b): ai cũng bấm được, kể cả người phụ trách. */
  askAi: boolean;
  /** Mình phụ trách thẻ nên phải chờ người khác review. */
  waitsForOther: boolean;
}

export function cardActions({ card, claim }: BoardCard, me: Me | null, facts: { hasOpenSprint: boolean; needsPrLink: boolean; accepted: boolean }): CardActionSet {
  const can = (to: CardState, move: MoveFacts) => me !== null && checkMove(card, to, me.memberId, move).ok;
  const self = card.mode === 'self';
  return {
    // Việc giao cho agent chỉ bắt đầu được khi đã nhận đúng nội dung hiện tại (R11).
    start: can('doing', { hasOpenSprint: facts.hasOpenSprint, accepted: facts.accepted, claimFree: claim === null }),
    link: (self || facts.needsPrLink) && can('review', { holdsClaim: claim !== null && claim.deviceId === me?.deviceId, prUrl: 'x' }),
    release: card.state === 'doing' && can('ready', { reason: 'x', lostContact: claim === null || claim.lost }),
    review: can('done', { confirmed: true }),
    askAi: card.state === 'review' && card.prUrl !== null,
    waitsForOther: card.state === 'review' && me !== null && card.assigneeId === me.memberId,
  };
}
