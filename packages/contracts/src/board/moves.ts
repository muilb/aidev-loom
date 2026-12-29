// Luật chuyển trạng thái thẻ (bảng F17 R9). App và trạm cùng gọi `checkMove`; trạm là bên quyết cuối.
import { MAX_REQUEST_CHARS } from '../workflow.ts';
import type { Card, CardState } from './card.ts';
import { cardAgentRequest } from './content.ts';

/** Mục còn thiếu để thẻ được sang "Sẵn sàng" (R5). `too_long`: yêu cầu đưa cho agent vượt trần của một session. */
export const READY_GAPS = ['request', 'criteria', 'assignee', 'size', 'size_too_large', 'sprint', 'too_long'] as const;
export type ReadyGap = (typeof READY_GAPS)[number];

/** Mọi mục còn thiếu, để màn hình báo một lần. Rỗng = đủ điều kiện. */
export function readyGaps(card: Card, hasOpenSprint: boolean): ReadyGap[] {
  const gaps: ReadyGap[] = [];
  if (card.request.trim() === '') gaps.push('request');
  if (card.criteria.length === 0) gaps.push('criteria');
  if (card.assigneeId === null) gaps.push('assignee');
  if (card.size === null) gaps.push('size');
  if (card.size === 'L') gaps.push('size_too_large');
  if (!hasOpenSprint) gaps.push('sprint');
  // Tính cả lý do cần sửa và link PR trước: lúc này chưa biết máy nào chạy, nên lấy trường hợp dài nhất (R23b).
  if (card.mode === 'agent' && cardAgentRequest(card, { fromBase: true }).length > MAX_REQUEST_CHARS) gaps.push('too_long');
  return gaps;
}

/** `other` = thành viên khác người phụ trách. `otherWhenLost`: người khác cũng làm được khi máy giữ thẻ mất liên lạc (R26). */
type MoveRule = Readonly<{ by: 'member' | 'assignee' | 'other'; otherWhenLost?: boolean }>;
const CANCEL: MoveRule = { by: 'member' };
/** Toàn bộ chuyển hợp lệ. Cặp không có ở đây thì không ai chuyển được. */
export const CARD_MOVES: Readonly<Record<CardState, Readonly<Partial<Record<CardState, MoveRule>>>>> = {
  backlog: { ready: { by: 'member' }, cancelled: CANCEL },
  ready: { doing: { by: 'assignee' }, cancelled: CANCEL },
  doing: { review: { by: 'assignee' }, ready: { by: 'assignee', otherWhenLost: true }, cancelled: CANCEL },
  review: { done: { by: 'other' }, ready: { by: 'other' }, cancelled: CANCEL },
  done: {},
  cancelled: {},
};

/** Điều cần biết ngoài thẻ, do bên gọi đưa vào. Khoá vắng = chưa có, tức là không đạt điều kiện đó. */
export interface MoveFacts {
  hasOpenSprint?: boolean;
  /**
   * Đã nhận đúng nội dung hiện tại (R11): app so mã băm; trạm không biết việc nhận nên coi là đạt khi lệnh mang đúng số bản
   * hiện tại. Việc tự làm không cần, vì không có session nào được tạo.
   */
  accepted?: boolean;
  /** Không máy nào đang giữ thẻ (R15). */
  claimFree?: boolean;
  /** Lệnh đến từ máy đang giữ, với mã giữ còn hiệu lực (INV-24). */
  holdsClaim?: boolean;
  /** Máy giữ thẻ đã mất liên lạc (R26). */
  lostContact?: boolean;
  /** Link PR của lần làm này (R19). */
  prUrl?: string | null;
  /** Lý do trả lại, hoặc phần cần sửa (R22). */
  reason?: string | null;
  /** Người dùng đã xác nhận: đã xem PR và điều kiện xong (R21), hoặc đồng ý huỷ. */
  confirmed?: boolean;
}

export const MOVE_REFUSALS = [
  'not_allowed', 'not_assignee', 'assignee_not_allowed', 'not_ready', 'not_accepted', 'claimed', 'claim_expired', 'pr_required',
  'reason_required', 'confirm_required',
] as const;
export type MoveRefusal = (typeof MOVE_REFUSALS)[number];
export type MoveResult = { ok: true } | { ok: false; refusal: MoveRefusal; gaps?: ReadyGap[] };

const refuse = (refusal: MoveRefusal): MoveResult => ({ ok: false, refusal });

/** Thẻ chưa có người phụ trách thì không ai được tính là "người khác": không được tự review việc không rõ của ai. */
function checkActor(rule: MoveRule, card: Card, memberId: string, facts: MoveFacts): MoveRefusal | null {
  if (rule.by === 'member') return null;
  const isAssignee = card.assigneeId === memberId;
  if (rule.by === 'assignee') return isAssignee || (rule.otherWhenLost === true && facts.lostContact === true) ? null : 'not_assignee';
  return isAssignee || card.assigneeId === null ? 'assignee_not_allowed' : null;
}

/** Kiểm mục còn thiếu cả lúc bắt đầu, vì thẻ sửa được khi đang "Sẵn sàng" (ví dụ cỡ vừa đổi sang L). */
function checkReady(card: Card, facts: MoveFacts, starting: boolean): MoveResult {
  const gaps = readyGaps(card, facts.hasOpenSprint === true);
  if (gaps.length > 0) return { ok: false, refusal: 'not_ready', gaps };
  if (!starting) return { ok: true };
  if (card.mode === 'agent' && facts.accepted !== true) return refuse('not_accepted');
  return facts.claimFree === true ? { ok: true } : refuse('claimed');
}

/** Kiểm một lần chuyển thẻ theo bảng R9: cặp trạng thái, rồi người làm, rồi điều kiện. */
export function checkMove(card: Card, to: CardState, memberId: string, facts: MoveFacts = {}): MoveResult {
  const rule = CARD_MOVES[card.state][to];
  if (rule === undefined) return refuse('not_allowed');
  const actor = checkActor(rule, card, memberId, facts);
  if (actor !== null) return refuse(actor);
  switch (to) {
    case 'ready':
      if (card.state === 'backlog') return checkReady(card, facts, false);
      return (facts.reason ?? '').trim() === '' ? refuse('reason_required') : { ok: true };
    case 'doing':
      return checkReady(card, facts, true);
    case 'review':
      if (facts.holdsClaim !== true) return refuse('claim_expired');
      return (facts.prUrl ?? '') === '' ? refuse('pr_required') : { ok: true };
    default:
      return facts.confirmed === true ? { ok: true } : refuse('confirm_required');
  }
}
