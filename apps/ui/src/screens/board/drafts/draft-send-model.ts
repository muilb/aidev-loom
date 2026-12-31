// Đọc tiến độ tạo thẻ từ danh sách nháp (F17 R45; T-17-88), hàm thuần: đã tạo bao nhiêu, còn thẻ nào, đang hỏi về thẻ nào.
import type { ApiInput, DraftSend } from '@aidev/contracts';

/** Các thẻ đang chọn, theo thứ tự; `index` là vị trí trong danh sách gốc. */
export type DraftCards = ApiInput<'board.drafts.create'>['cards'];
export type DraftSendItem = DraftSend['items'][number];
export type CreatedDraft = Extract<DraftSendItem, { step: 'created' }>;

export const isCreated = (i: DraftSendItem): i is CreatedDraft => i.step === 'created';

/** Thẻ đang chọn mà chưa tạo. */
export function leftToCreate(cards: DraftCards, send: DraftSend | null): DraftCards {
  const made = new Set(send?.items.filter(isCreated).map((i) => i.index));
  return cards.filter((c) => !made.has(c.index));
}

/** "Đã tạo 3/7": thẻ đã bỏ chọn trước khi tạo thì không tính vào tổng. */
export function createdCount(cards: DraftCards, send: DraftSend | null): { done: number; total: number } {
  const done = send?.items.filter(isCreated).length ?? 0;
  const left = send?.state === 'sending' ? send.items.length - done : leftToCreate(cards, send).length;
  return { done, total: done + left };
}

export interface SameTitle {
  index: number;
  /** `null` = thẻ không còn được chọn: màn thẻ nháp tự bỏ chọn khi bảng mới tới và thẻ mang nhãn "Giống …". */
  title: string | null;
  /** Các thẻ trên bảng cùng tiêu đề. */
  cardIds: readonly string[];
}
/** Thẻ làm lần tạo dừng lại để hỏi. */
export function askedAbout(cards: DraftCards, send: DraftSend | null): SameTitle | null {
  if (send?.state !== 'stopped' || send.reason !== 'draft_same_title') return null;
  for (const i of send.items) {
    if (i.step === 'created' || !i.same) continue;
    return { index: i.index, title: cards.find((c) => c.index === i.index)?.draft.title ?? null, cardIds: i.same };
  }
  return null;
}

/** Dừng vì kết nối, vì cả bảng, hoặc đang hỏi về trùng tiêu đề: không phải trạm từ chối một thẻ. */
const NOT_ABOUT_A_CARD: ReadonlySet<string> = new Set([
  'station_offline', 'station_version', 'not_joined', 'cert_changed', 'cert_not_confirmed', 'board_too_large', 'project_not_linked', 'limit_reached', 'drafts_sending', 'draft_same_title',
]);
/** Thẻ bị trạm từ chối làm lần tạo dừng lại; `title` là `null` khi thẻ đã được bỏ chọn. */
export function refusedCard(cards: DraftCards, send: DraftSend | null): Pick<SameTitle, 'index' | 'title'> | null {
  // Không có lý do = app bị tắt giữa chừng.
  if (send?.state !== 'stopped' || send.reason === undefined || NOT_ABOUT_A_CARD.has(send.reason)) return null;
  const at = send.items.find((i) => i.step !== 'created');
  return at ? { index: at.index, title: cards.find((c) => c.index === at.index)?.draft.title ?? null } : null;
}
