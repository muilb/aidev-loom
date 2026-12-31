// Màn thẻ nháp (F17 R44, R46; T-17-87), hàm thuần: thẻ nào sai, thẻ nào chưa nên chọn, và đúng các thẻ sẽ gửi.
import {
  draftHasHidden, draftProblems, redactDraft, redactSecrets, sameTitleFinder, toCardDraft,
  type ApiInput, type Card, type CardDraft, type DraftCard, type DraftProblem, type DraftSend, type Locale,
} from '@aidev/contracts';
import { fromTable, type DraftItem } from './draft-actions.ts';
import { checkCard, formOf, type CardForm } from '../card-form.ts';

export type DraftFormField = 'title' | 'request' | 'criteria' | 'size' | 'workflow';
export type SendItem = DraftSend['items'][number];
/** `seen`: các lý do "chưa nên chọn" đang hiện lúc người dùng bấm. Có lý do mới thì phải hỏi lại, tức là về bỏ chọn. */
export interface DraftEdit { form?: CardForm; choice?: { on: boolean; seen: readonly string[] } }
/** Theo vị trí của thẻ trong khối, từ 0. */
export type DraftEdits = Readonly<Record<string, DraftEdit>>;

export interface DraftRow {
  index: number;
  source: DraftItem;
  form: CardForm;
  /** Đúng bản sẽ gửi, chuỗi giống khoá đã che. */
  draft: CardDraft;
  problems: DraftProblem[];
  hidden: boolean;
  /** Thẻ cùng tiêu đề đang có trên bảng. */
  same: readonly Card[];
  warnings: readonly string[];
  checked: boolean;
  /** Đã gửi hoặc đã tạo: không sửa, không bỏ chọn được. */
  locked: boolean;
  sent: SendItem | undefined;
}

export interface RowsInput {
  cards: readonly DraftItem[];
  edits: DraftEdits;
  locale: Locale;
  board: readonly Card[];
  /** `null` = chưa đọc được danh sách workflow, nên chưa kiểm mục này. */
  workflows: ReadonlySet<string> | null;
  send: DraftSend | null;
}

export function draftRows({ cards, edits, locale, board, workflows, send }: RowsInput): DraftRow[] {
  const sameAs = sameTitleFinder(board);
  const written = cards.filter((c): c is DraftCard => !fromTable(c));
  return cards.map((source, index) => {
    const edit = edits[index];
    const form = edit?.form ?? formOf(fromTable(source) ? source.draft : toCardDraft(source, written, locale));
    const draft = redactDraft(checkCard(form).draft);
    const sent = send?.items.find((i) => i.index === index);
    const locked = sent?.step === 'created' || sent?.step === 'sent' || (send?.state === 'sending' && sent !== undefined);
    const hidden = draftHasHidden(draft);
    // Thẻ đã gửi có thể đã nằm trên bảng: không báo là giống chính nó.
    const same = locked ? [] : sameAs(draft.title);
    const warnings = [...(hidden ? ['hidden'] : []), ...same.map((c) => c.id)];
    const choice = edit?.choice;
    const checked = locked || (choice ? choice.on && warnings.every((w) => choice.seen.includes(w)) : warnings.length === 0);
    const problems = draftProblems(draft, workflows ?? new Set([draft.workflow]));
    return { index, source, form, draft, problems, hidden, same, warnings, checked, locked, sent };
  });
}

/** Khoá được che ngay khi gõ hay dán, để chữ trong ô đúng bản sẽ gửi. */
export function editDraft<K extends DraftFormField>(edits: DraftEdits, row: DraftRow, key: K, value: CardForm[K]): DraftEdits {
  const form = { ...row.form, [key]: redactSecrets(value) };
  return { ...edits, [row.index]: { ...edits[row.index], form } };
}
export const chooseDraft = (edits: DraftEdits, row: DraftRow, on: boolean): DraftEdits => ({ ...edits, [row.index]: { ...edits[row.index], choice: { on, seen: row.warnings } } });
/** Về lại chữ agent đã viết, hoặc chữ trong bảng. */
export function resetDraft(edits: DraftEdits, { index }: DraftRow): DraftEdits {
  const { form: _form, ...rest } = edits[index] ?? {};
  return { ...edits, [index]: rest };
}

export type DraftToCreate = ApiInput<'board.drafts.create'>['cards'][number];
/** Các thẻ đang chọn, theo thứ tự trong khối. Chọn thẻ đang mang nhãn "Giống …" là đã đồng ý trùng (R44). */
export const draftsToCreate = (rows: readonly DraftRow[]): DraftToCreate[] =>
  rows.filter((r) => r.checked && r.sent?.step !== 'created').map(({ index, draft, same }) => ({ index, draft, allowSameTitle: same.length > 0 }));
/** Số thẻ đang chọn mà còn lỗi: lớn hơn 0 thì nút tạo tắt. */
export const brokenChosen = (rows: readonly DraftRow[]): number => rows.filter((r) => r.checked && !r.locked && r.problems.length > 0).length;
