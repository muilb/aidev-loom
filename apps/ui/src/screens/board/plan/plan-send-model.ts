// Đọc lần đưa đi của kế hoạch sprint (F17 R38, R40, R41; T-17-80), hàm thuần. Mọi điều ở đây tính lại từ kế hoạch, bảng và `send` đã lưu, nên
// đóng màn hay mở lại app vẫn ra như cũ.
import { planItemState, type BoardPlan, type BoardSnapshot, type Card, type PlanItem, type SprintPlan } from '@aidev/contracts';
import type { CardLocal } from '../card-model.ts';
import type { PlanRowData } from './plan-model.ts';

export type PlanSend = NonNullable<BoardPlan['send']>;
export type SendItem = PlanSend['items'][number];
/** Người và cỡ của một thẻ. */
export type Holder = SendItem['before'];

const sameHolder = (a: Holder, b: Holder) => a.assigneeId === b.assigneeId && a.size === b.size;

export const sentCount = ({ items }: PlanSend) => ({ done: items.filter((i) => i.step === 'ready').length, total: items.length });

/** Số thẻ đọc cho trình đọc màn hình: chỉ đổi sau mỗi phần tư, để 100 thẻ không thành 100 câu. */
export function spokenCount({ done, total }: { done: number; total: number }): number {
  const step = Math.max(1, Math.ceil(total / 4));
  return Math.floor(done / step) * step;
}

/** Người lập đã xem bản `rev` của thẻ và dùng bản đó (R38). */
export function confirmItem(plan: SprintPlan, cardId: string, rev: number): SprintPlan {
  return plan.items.some((i) => i.cardId === cardId && i.rev !== rev) ? { ...plan, items: plan.items.map((i) => (i.cardId === cardId ? { ...i, rev } : i)) } : plan;
}

/**
 * Thẻ của lệnh có thể đã tới trạm mà câu trả lời bị mất: bảng đã đổi đúng như lệnh đó, còn kế hoạch thì chưa biết (R41). App gửi lần lượt nên
 * chỉ có thể là thẻ đầu tiên chưa xong. Đoán sai cũng không sao: lúc đưa tiếp engine hỏi lại trạm bằng mã cũ rồi mới so bản.
 */
function unanswered(send: PlanSend, rows: readonly PlanRowData[]): string | null {
  const next = send.items.find((i) => i.step === 'waiting' || i.step === 'assigned');
  const { card, item } = rows.find((r) => r.item.cardId === next?.cardId) ?? {};
  if (!next || !card || !item || card.rev !== item.rev + 1) return null;
  const moved = card.state === 'ready' && card.sprintId === send.sprintId;
  const assigned = card.state === 'backlog' && next.step === 'waiting' && sameHolder(card, item) && !sameHolder(card, next.before);
  return moved || assigned ? item.cardId : null;
}

/**
 * Bảng trên màn là bản sao, tới sau câu trả lời của trạm. Số bản trong kế hoạch luôn là bản đã có thật, nên thẻ có số nhỏ hơn là bản sao chưa
 * kịp cập nhật, không phải "vừa đổi". Thẻ vừa được đặt người và cỡ thì hiện luôn như trạm đã ghi.
 */
function catchUp(row: PlanRowData, send: PlanSend | null): PlanRowData {
  const { item, card } = row;
  if (card?.state !== 'backlog' || card.rev >= item.rev) return row;
  const state = planItemState({ ...item, rev: card.rev }, card);
  const wrote = send?.items.some((i) => i.cardId === item.cardId && (i.step === 'assigned' || i.step === 'refused'));
  return { ...row, state, card: wrote ? { ...card, rev: item.rev, assigneeId: item.assigneeId, size: item.size } : card };
}

/** Thẻ trạm đã chuyển sang "Sẵn sàng" mà bản sao còn ghi Backlog. Sprint đó đóng rồi thì thẻ về Backlog là thật. */
export function sentAhead(send: PlanSend | null, { cards, sprints }: Pick<BoardSnapshot, 'cards' | 'sprints'>): ReadonlySet<string> {
  if (send === null || sprints.some((s) => s.id === send.sprintId && s.state === 'closed')) return new Set();
  const ready = new Set(send.items.filter((i) => i.step === 'ready').map((i) => i.cardId));
  return new Set(cards.filter(({ card }) => card.state === 'backlog' && ready.has(card.id)).map(({ card }) => card.id));
}

/** Trạng thái các dòng khi có lần đưa đi: thẻ khác với kế hoạch vì chính lần đó thì không phải "vừa đổi" hay "đã rời Backlog". */
export function settleRows(planned: readonly PlanRowData[], send: PlanSend | null): readonly PlanRowData[] {
  const rows = planned.map((r) => catchUp(r, send));
  if (send === null || send.state === 'finished') return rows;
  const settled = (r: PlanRowData): PlanRowData => ({ ...r, state: { state: 'current', gaps: [] } });
  // Đang gửi thì bảng và kế hoạch đổi liên tục, đọc lệch nhau một nhịp; lúc này cũng không sửa được gì.
  if (send.state === 'sending') return rows.map(settled);
  const mine = unanswered(send, rows);
  return mine === null ? rows : rows.map((r) => (r.item.cardId === mine ? { ...settled(r), unanswered: true } : r));
}

/** Thẻ đã có người và cỡ mới mà chưa sang "Sẵn sàng" (R41). */
export interface HalfSent {
  card: Card;
  before: Holder;
}
export function halfSent(rows: readonly PlanRowData[], send: PlanSend | null): ReadonlyMap<string, HalfSent> {
  const steps = new Map(send?.state === 'sending' ? [] : send?.items.map((i) => [i.cardId, i]));
  const wrote = (step: SendItem, item: PlanItem, card: Card) =>
    // Bị từ chối ở lệnh chuyển thì `step` không còn nói đã ghi người chưa, nên so với kế hoạch.
    step.step !== 'ready' && !sameHolder(card, step.before) && (step.step === 'assigned' || sameHolder(card, item));
  return new Map(rows.flatMap(({ item, card }) => {
    const step = steps.get(item.cardId);
    return step && card?.state === 'backlog' && wrote(step, item, card) ? [[item.cardId, { card, before: step.before }]] : [];
  }));
}

/** Phần của thẻ mà người lập phải đọc lại; người và cỡ thì kế hoạch tự giữ. */
const CONTENT = ['title', 'request', 'criteria', 'mode', 'workflow'] as const;
export type ContentField = (typeof CONTENT)[number];
export const contentChanges = (seen: Card, now: Card): ContentField[] => CONTENT.filter((k) => JSON.stringify(seen[k]) !== JSON.stringify(now[k]));

export interface Waiting {
  memberId: string | null;
  /** Thẻ giao cho agent, chờ người này đọc và nhận. */
  accept: number;
  /** Thẻ tự làm, không cần nhận, chờ người này bắt đầu. */
  start: number;
}
/**
 * Sau khi đưa đi, thẻ nào còn chờ ai (R40), theo thứ tự thành viên. Thẻ người khác đã nhận thì chỉ máy họ biết, tới khi máy họ bắt đầu làm.
 * Bản sao của bảng chưa kịp cập nhật thì chưa nói gì, để không ra số thiếu.
 */
export function waitingFor(send: PlanSend, board: BoardSnapshot, local: readonly CardLocal[]): Waiting[] {
  const { cards, members } = board;
  if (sentAhead(send, board).size > 0) return [];
  const sent = new Set(send.items.filter((i) => i.step === 'ready').map((i) => i.cardId));
  const accepted = new Set(local.filter((l) => l.accept === 'accepted').map((l) => l.cardId));
  const left = cards.filter(({ card, claim }) => sent.has(card.id) && card.state === 'ready' && claim === null && !(card.mode === 'agent' && accepted.has(card.id))).map((c) => c.card);
  const people = [...new Set([...members.map((m) => m.id), ...left.map((c) => c.assigneeId)])];
  return people
    .map((memberId) => {
      const mine = left.filter((c) => c.assigneeId === memberId);
      const accept = mine.filter((c) => c.mode === 'agent').length;
      return { memberId, accept, start: mine.length - accept };
    })
    .filter((w) => w.accept + w.start > 0);
}
