// Sửa và đọc bản kế hoạch sprint (F17 R36, R39; T-17-79), hàm thuần. Mỗi hàm sửa trả bản mới, hoặc đúng bản cũ khi không có gì đổi.
// Thẻ còn thiếu mục nào thì hỏi `planItemState` của contracts, không tự tính luật.
import { cardTokens, PLAN_MAX, planItemState, type BoardCard, type BoardSnapshot, type Card, type CardDraft, type CardSize, type PlanItem, type PlanItemState, type SprintPlan } from '@aidev/contracts';
import { toColumns } from '../model.ts';
import type { SprintDraft } from '../sprint-model.ts';

/** Ô ngày để trống là `''` ở form, `null` ở kế hoạch. */
export const toPlanSprint = ({ startsOn, endsOn, ...rest }: SprintDraft): SprintPlan['sprint'] => ({ ...rest, startsOn: startsOn || null, endsOn: endsOn || null });
export const toSprintDraft = ({ startsOn, endsOn, ...rest }: SprintPlan['sprint']): SprintDraft => ({ ...rest, startsOn: startsOn ?? '', endsOn: endsOn ?? '' });

/** Thẻ Backlog chưa vào kế hoạch, đúng thứ tự trong cột. */
export function backlogLeft(cards: readonly BoardCard[], items: readonly PlanItem[], sent: ReadonlySet<string> = new Set()): Card[] {
  const planned = new Set([...items.map((i) => i.cardId), ...sent]);
  return toColumns(cards).backlog.map((c) => c.card).filter((c) => !planned.has(c.id));
}

/** Số thẻ còn thêm được vào kế hoạch. */
export const roomIn = (items: readonly PlanItem[]) => PLAN_MAX - items.length;

/** Thêm thẻ vào trước `beforeId` (`null` = cuối), với người và cỡ đang có trên thẻ. Quá trần thì không thêm thẻ nào. */
export function addCards(plan: SprintPlan, cards: readonly Card[], beforeId: string | null = null): SprintPlan {
  const planned = new Set(plan.items.map((i) => i.cardId));
  const added = cards.filter((c) => !planned.has(c.id)).map(({ id, rev, assigneeId, size }): PlanItem => ({ cardId: id, rev, assigneeId, size }));
  if (added.length === 0 || added.length > roomIn(plan.items)) return plan;
  const at = beforeId === null ? -1 : plan.items.findIndex((i) => i.cardId === beforeId);
  return { ...plan, items: plan.items.toSpliced(at < 0 ? plan.items.length : at, 0, ...added) };
}

export function removeItems(plan: SprintPlan, ids: ReadonlySet<string>): SprintPlan {
  const items = plan.items.filter((i) => !ids.has(i.cardId));
  return items.length === plan.items.length ? plan : { ...plan, items };
}

/** Khoá vắng = giữ nguyên mục đó của từng thẻ. */
export type Assignment = Partial<Pick<PlanItem, 'assigneeId' | 'size'>>;
export function assignItems(plan: SprintPlan, ids: ReadonlySet<string>, patch: Assignment): SprintPlan {
  return Object.keys(patch).length === 0 ? plan : { ...plan, items: plan.items.map((i) => (ids.has(i.cardId) ? { ...i, ...patch } : i)) };
}

/** Đặt thẻ ngay sau `afterId`; `null` = lên đầu. */
export function moveItem(plan: SprintPlan, cardId: string, afterId: string | null): SprintPlan {
  const item = plan.items.find((i) => i.cardId === cardId);
  const rest = plan.items.filter((i) => i.cardId !== cardId);
  const at = afterId === null ? 0 : rest.findIndex((i) => i.cardId === afterId) + 1;
  if (item === undefined || (afterId !== null && at === 0) || plan.items[at] === item) return plan;
  return { ...plan, items: rest.toSpliced(at, 0, item) };
}

/**
 * Người lập vừa tự lưu thẻ ngay từ màn này nên bản mới là bản đã xem, không phải "vừa đổi" (R38). Người và cỡ chỉ theo thẻ khi chính lần lưu
 * này đổi chúng: phần đã đặt trong kế hoạch là của kế hoạch.
 */
export function cardSaved(plan: SprintPlan, before: Card, saved: CardDraft): SprintPlan {
  if (!plan.items.some((i) => i.cardId === before.id)) return plan;
  const items = plan.items.map((i): PlanItem => i.cardId !== before.id ? i : {
    cardId: i.cardId,
    rev: i.rev === before.rev ? before.rev + 1 : i.rev,
    assigneeId: saved.assigneeId === before.assigneeId ? i.assigneeId : saved.assigneeId,
    size: saved.size === before.size ? i.size : saved.size,
  });
  return { ...plan, items };
}

export interface PlanRowData {
  item: PlanItem;
  /** Vắng = thẻ không còn trên bảng. */
  card: Card | undefined;
  state: PlanItemState;
  /** Chưa rõ trạm đã nhận lệnh gần nhất của thẻ này chưa (R41); `settleRows` đặt. */
  unanswered?: boolean;
}
export function planRows(items: readonly PlanItem[], cards: readonly BoardCard[]): PlanRowData[] {
  const byId = new Map(cards.map(({ card }) => [card.id, card]));
  return items.map((item) => {
    const card = byId.get(item.cardId);
    return { item, card, state: planItemState(item, card) };
  });
}
const inBacklog = (rows: readonly PlanRowData[]) => rows.flatMap(({ item, card, state }) => (card && state.state !== 'gone' ? [{ item, card }] : []));

export interface Workload {
  /** `null` = các thẻ chưa có người phụ trách. */
  memberId: string | null;
  sizes: Record<CardSize | 'none', number>;
  /** Thẻ đang ở cột "Đang làm" của người này, ngoài kế hoạch. */
  doing: number;
  /** Tổng trần token của các thẻ giao cho agent (R6). */
  tokens: number;
}
/**
 * Số thẻ trong kế hoạch theo từng người (R39), theo thứ tự thành viên trên trạm nên không thành xếp hạng. Trần session chỉ biết ở máy này
 * (`me`), người khác tính theo cỡ.
 */
export function workloads(rows: readonly PlanRowData[], board: BoardSnapshot, me: string | null, sessionCap: number): Workload[] {
  const known = board.members.map((m) => m.id);
  const planned = inBacklog(rows);
  const people = new Set(planned.map(({ item }) => item.assigneeId));
  const order = [...known.filter((id) => people.has(id)), ...[...people].filter((id) => id !== null && !known.includes(id)), ...(people.has(null) ? [null] : [])];
  return order.map((memberId) => {
    const sizes = { S: 0, M: 0, L: 0, none: 0 };
    let tokens = 0;
    for (const { item, card } of planned) {
      if (item.assigneeId !== memberId) continue;
      sizes[item.size ?? 'none']++;
      if (item.size !== null && card.mode === 'agent') tokens += cardTokens(item.size, memberId === me ? sessionCap : Infinity) ?? 0;
    }
    const doing = memberId === null ? 0 : board.cards.filter(({ card }) => card.state === 'doing' && card.assigneeId === memberId).length;
    return { memberId, sizes, doing, tokens };
  });
}

/** Người phụ trách duy nhất của cả kế hoạch (R39, R21). Còn thẻ chưa có người thì chưa kết luận. */
export function soleAssignee(rows: readonly PlanRowData[]): string | null {
  const people = new Set(inBacklog(rows).map(({ item }) => item.assigneeId));
  return people.size === 1 ? ([...people][0] ?? null) : null;
}
