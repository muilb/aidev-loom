// Form tạo, sửa thẻ (F17 R5, R28; T-17-20), hàm thuần. Mỗi ô đã sửa nhớ bản nó bắt đầu từ đó, nên khi thẻ đổi ở nơi khác thì
// ô chưa sửa tự lấy bản mới, còn ô cả hai cùng sửa phải để người dùng chọn.
import { cardAgentRequest, CardDraftSchema, DEFAULT_CARD_WORKFLOW, readyGaps, type Card, type CardDraft, type ReadyGap } from '@aidev/contracts';

/** Giá trị các ô dạng chữ; `''` = chưa chọn. `criteria`: mỗi dòng một điều kiện. */
export interface CardForm {
  title: string;
  request: string;
  criteria: string;
  assigneeId: string;
  size: '' | 'S' | 'M' | 'L';
  mode: CardDraft['mode'];
  workflow: string;
}
export type CardField = keyof CardForm;
/** Chỉ các ô đã sửa. `base`: giá trị trên trạm lúc bắt đầu sửa, hoặc lúc chọn giữ chữ của mình. */
export type CardEdits = { [K in CardField]?: { mine: CardForm[K]; base: CardForm[K] } };

const EMPTY: CardForm = { title: '', request: '', criteria: '', assigneeId: '', size: '', mode: 'agent', workflow: DEFAULT_CARD_WORKFLOW };

/** `null` = thẻ mới. */
export function formOf(card: CardDraft | null): CardForm {
  if (card === null) return EMPTY;
  const { title, request, criteria, assigneeId, size, mode, workflow } = card;
  return { title, request, criteria: criteria.join('\n'), assigneeId: assigneeId ?? '', size: size ?? '', mode, workflow };
}

const keys = (edits: CardEdits) => Object.keys(edits) as CardField[];
/** Ô khác bản trên trạm; ô mà nơi khác vừa lưu đúng như vậy thì không tính. */
export const changedFields = (edits: CardEdits, now: CardForm) => keys(edits).filter((k) => edits[k]?.mine !== now[k]);
/** Ô cả hai cùng sửa và khác nhau (AC-17-29). */
export const clashes = (edits: CardEdits, now: CardForm) => changedFields(edits, now).filter((k) => edits[k]?.base !== now[k]);

export function editCard<K extends CardField>(edits: CardEdits, key: K, mine: CardForm[K], now: CardForm): CardEdits {
  const { [key]: old, ...rest } = edits;
  return mine === now[key] ? (rest as CardEdits) : { ...edits, [key]: { mine, base: old ? old.base : now[key] } };
}
/** Đã xem bản mới và giữ chữ của mình. */
export function keepMine(edits: CardEdits, key: CardField, now: CardForm): CardEdits {
  const old = edits[key];
  return old ? { ...edits, [key]: { ...old, base: now[key] } } : edits;
}
export function mergeForm(edits: CardEdits, now: CardForm): CardForm {
  return { ...now, ...Object.fromEntries(keys(edits).map((k) => [k, edits[k]?.mine])) };
}

/** Thẻ gửi đi và các ô sai. */
export function checkCard(form: CardForm): { draft: CardDraft; invalid: ReadonlySet<PropertyKey> } {
  const criteria = form.criteria.split(/\r?\n/).map((c) => c.trim()).filter((c) => c !== '');
  const draft: CardDraft = { ...form, criteria, assigneeId: form.assigneeId || null, size: form.size || null };
  return { draft, invalid: new Set(CardDraftSchema.safeParse(draft).error?.issues.map((i) => i.path[0] ?? '')) };
}

const NEW_CARD = { id: '', projectId: '', number: 1, state: 'backlog', sprintId: null, position: 0, blocked: null, prUrl: null, rework: [], rev: 1, createdAt: 0, updatedAt: 0 } as const;
/** Số ký tự sẽ đưa cho agent, đúng cách `readyGaps` so với trần: cả lý do cần sửa và link PR của lần trước. */
export function requestLength(card: Card | null, draft: CardDraft): number {
  const rework = card?.rework ?? [];
  return draft.request === '' && draft.criteria.length === 0 && rework.length === 0 ? 0 : cardAgentRequest({ ...draft, rework }, { fromBase: true }).length;
}
/** Mục còn thiếu nếu lưu đúng form này (R5). */
export function formGaps(card: Card | null, draft: CardDraft, hasOpenSprint: boolean): ReadyGap[] {
  return readyGaps({ ...NEW_CARD, rework: [], ...card, ...draft }, hasOpenSprint);
}
