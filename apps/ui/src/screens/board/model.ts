// Xếp và lọc thẻ của màn Bảng việc (F17 §5), hàm thuần. Thẻ được chuyển đi đâu thì hỏi `checkMove` của contracts, không tự tính luật.
import { CARD_COLUMNS, checkMove, type BoardCard, type Card, type MoveResult, type Sprint } from '@aidev/contracts';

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

export type Column = (typeof CARD_COLUMNS)[number];
export type Columns = Record<Column, BoardCard[]>;

/** Chia thẻ theo cột, đúng thứ tự trong cột. Thẻ đã huỷ không có cột. */
export function toColumns(cards: readonly BoardCard[]): Columns {
  const out: Columns = { backlog: [], ready: [], doing: [], review: [], done: [] };
  for (const c of cards) if (c.card.state !== 'cancelled') out[c.card.state].push(c);
  for (const c of CARD_COLUMNS) out[c].sort((a, b) => a.card.position - b.card.position || a.card.number - b.card.number);
  return out;
}

/** Các đích không cần nhập gì thêm. Bắt đầu, trả lại, cần sửa có nút riêng trên thẻ (T-17-23). */
export type MoveTarget = 'ready' | 'done' | 'cancelled';

/** `me`: mình trên trạm; chưa biết thì không có đích "Xong", vì người phụ trách không tự xác nhận được (R21). */
export function moveTargets(card: Card, hasOpenSprint: boolean, me: string | null = null): { to: MoveTarget; result: MoveResult }[] {
  // Hỏi xác nhận là việc của hộp thoại.
  const check = (to: MoveTarget) => ({ to, result: checkMove(card, to, me ?? '', { hasOpenSprint, confirmed: true }) });
  const direct = card.state === 'backlog' ? [check('ready')] : me !== null ? [check('done')] : [];
  return [...direct, check('cancelled')].filter(({ result }) => result.ok || result.refusal === 'not_ready');
}

/**
 * `afterId` để thẻ đứng ngay trước `targetId` (`null` = cuối cột), tính trên cả cột nên thẻ đang bị lọc ẩn vẫn giữ chỗ. `undefined` = thẻ
 * đích vừa rời cột: không còn chỗ để tính, thẻ đang kéo ở yên. */
export const afterIdBefore = (column: readonly BoardCard[], cardId: string, targetId: string | null) => afterIdIn(column.map((c) => c.card.id), cardId, targetId);
/** Như trên, cho một danh sách id bất kỳ. */
export function afterIdIn(all: readonly string[], cardId: string, targetId: string | null): string | null | undefined {
  const ids = all.filter((id) => id !== cardId);
  const at = targetId === null ? ids.length : ids.indexOf(targetId);
  return at < 0 ? undefined : (ids[at - 1] ?? null);
}

/** Các thẻ sẽ đứng trên `card` khi đặt sau `afterId`, gần nhất trước. */
export function aboveIn(cards: readonly BoardCard[], { id: cardId, state }: Card, afterId: string | null): string[] {
  const ids = toColumns(cards)[state as Column].map((c) => c.card.id).filter((id) => id !== cardId);
  return afterId === null ? [] : ids.slice(0, ids.indexOf(afterId) + 1).reverse();
}
/** `afterId` ở cột lúc này: thẻ gần nhất trong `above` còn ở cột; `undefined` = chính thẻ đã rời cột. */
export function afterIdNow(all: readonly string[], cardId: string, above: readonly string[]): string | null | undefined {
  return all.includes(cardId) ? (above.find((id) => all.includes(id)) ?? null) : undefined;
}

/** Chỗ mới (`afterId`) khi chuyển lên / xuống một chỗ; `undefined` = đã ở đầu hoặc cuối phần đang thấy. */
export interface Steps {
  up: string | null | undefined;
  down: string | null | undefined;
}

/** `Steps` của mọi thẻ đang thấy trong một cột. Tính một lượt cho cả cột: dò riêng từng thẻ thì cột 5 000 thẻ mất hơn nửa giây. */
export const columnSteps = (column: readonly BoardCard[], shown: readonly BoardCard[]) => stepsIn(column.map((c) => c.card.id), shown.map((c) => c.card.id));
/** Như trên, cho một danh sách id bất kỳ. */
export function stepsIn(ids: readonly string[], seen: readonly string[] = ids): Map<string, Steps> {
  const at = new Map(ids.map((id, i) => [id, i]));
  return new Map(
    seen.map((id, i) => {
      const above = seen[i - 1];
      return [id, { up: above === undefined ? undefined : (ids[(at.get(above) ?? 0) - 1] ?? null), down: seen[i + 1] }];
    }),
  );
}

/** Người sẽ review thẻ (R21: ai cũng được, trừ người phụ trách). Còn đúng một người thì nêu tên, nhiều người thì chưa biết là ai. */
export function soleReviewer(card: Card, members: readonly { id: string; name: string }[]): string | null {
  const others = members.filter((m) => m.id !== card.assigneeId);
  return card.state === 'review' && others.length === 1 ? (others[0]?.name ?? null) : null;
}
