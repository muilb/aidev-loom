// Bộ lọc ở sidebar của màn Bảng việc (F17 §5), hàm thuần.
import type { BoardCard, Sprint } from '@aidev/contracts';

export interface BoardFilter {
  /** `null` = mọi sprint. */
  sprintId: string | null;
  mine: boolean;
}

/** Sprint đang mở trước, rồi mới nhất trước. */
export function sortSprints(sprints: readonly Sprint[]): Sprint[] {
  const rank = (s: Sprint) => (s.state === 'open' ? 0 : 1);
  return [...sprints].sort((a, b) => rank(a) - rank(b) || b.startsOn.localeCompare(a.startsOn));
}

/** Thẻ Backlog chưa thuộc sprint nào nên luôn hiện, để còn kéo vào sprint (R5). `me: null` = chưa rõ mình là ai → không thẻ nào là của mình. */
export function visibleCards(cards: readonly BoardCard[], filter: BoardFilter, me: string | null): BoardCard[] {
  return cards.filter(({ card }) => {
    if (filter.mine && (me === null || card.assigneeId !== me)) return false;
    return filter.sprintId === null || card.state === 'backlog' || card.sprintId === filter.sprintId;
  });
}
