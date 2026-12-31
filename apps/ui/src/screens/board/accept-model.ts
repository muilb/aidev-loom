// Màn nhận việc (F17 R10, R10b, INV-22; T-17-28), hàm thuần. Mã băm, workflow và cách làm gửi lại đúng như đã hiện.
import type { ApiInput, ApiOutput, BoardCard, Card } from '@aidev/contracts';
import { hiddenCount } from '../../components/hidden-chars.ts';

export type AcceptPreview = ApiOutput<'board.acceptPreview'>['items'][number];
export type AcceptItem = ApiInput<'board.card.accept'>['items'][number];
type Local = ApiOutput<'board.get'>['local'][number];

/** Số việc giao cho agent của mình còn chờ nhận hoặc nhận lại. */
export function waitingForMe(cards: readonly BoardCard[], local: readonly Local[], memberId: string | null): number {
  const accepted = new Set(local.filter((l) => l.accept === 'accepted').map((l) => l.cardId));
  return cards.filter(({ card, claim }) => card.state === 'ready' && card.mode === 'agent' && claim === null && memberId !== null && card.assigneeId === memberId && !accepted.has(card.id)).length;
}

/**
 * Cỡ và workflow của đúng bản đang nhận (INV-22); bản sao bảng có thể đã khác. Engine chưa trả hai trường này thì lấy ở bảng.
 */
export const shownWork = (item: AcceptPreview, card: Card) =>
  item.workflowId === null ? { size: item.size ?? card.size, workflow: card.workflow } : { size: item.size, workflow: item.workflowId };

/** Một bản nội dung đã hiện; đổi bất cứ phần nào thì là bản khác. */
export const versionKey = (i: AcceptPreview) => JSON.stringify([i.cardId, i.contentHash, i.workflow?.source, i.workflow?.hash, i.fromBase, i.size, i.workflowId, i.pr]);

/**
 * Nơi sửa gửi lại khi nhận (R23): sửa tiếp khi đủ điều kiện, không thì PR mới; `newPr`: người dùng chọn "Mở PR mới". `null` = không phải lần sửa trong PR; `undefined` = chưa đọc
 * được PR nên chưa nhận được, không tự chuyển sang PR mới.
 */
export function placeOf({ pr }: AcceptPreview, newPr = false): AcceptItem['pr'] {
  if (pr === null) return null;
  if (newPr || pr.newPrReason !== null) return { target: 'new_pr', headSha: null };
  return pr.block === 'pr_unreadable' ? undefined : { target: 'continue', headSha: pr.headSha };
}

/** Điều người dùng đã chọn ở một thẻ. */
export interface AcceptChoice {
  checked?: boolean;
  newPr?: boolean;
}

export interface AcceptRow {
  item: AcceptPreview;
  key: string;
  /** Sẽ mở PR mới, do người dùng chọn hoặc không sửa tiếp được. */
  newPr: boolean;
  /** `null` = không nhận được lúc này. */
  sent: AcceptItem | null;
  /** Đổi hoặc mới thêm sau khi mở màn: người dùng có thể chưa đọc bản này. */
  changed: boolean;
  checked: boolean;
}

/**
 * Thẻ có ký tự ẩn, và thẻ vừa đổi trong lúc đang đọc, không tự được chọn: người dùng phải chọn riêng (R10b). Lựa chọn gắn với
 * đúng bản đã hiện nên không chuyển sang bản mới.
 */
export function acceptRows(items: readonly AcceptPreview[], opened: ReadonlySet<string>, choices: ReadonlyMap<string, AcceptChoice>): AcceptRow[] {
  return items.map((item) => {
    const key = versionKey(item);
    const { cardId, contentHash, fromBase, workflow, blocked } = item;
    const choice = choices.get(key);
    const newPr = choice?.newPr === true || (item.pr?.newPrReason ?? null) !== null;
    const pr = placeOf(item, newPr);
    const sent = blocked === null && workflow !== null && pr !== undefined ? { cardId, contentHash, fromBase, workflow, pr } : null;
    const changed = !opened.has(key);
    return { item, key, newPr, sent, changed, checked: sent !== null && (choice?.checked ?? (!changed && hiddenCount(item.agentRequest) === 0)) };
  });
}
