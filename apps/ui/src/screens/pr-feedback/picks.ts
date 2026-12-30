// Người phụ trách đã chọn gì ở màn chọn góp ý (F10 R13, F03 R16; T-10-40). Giữ khi đóng rồi mở lại hộp.
import { isNewFeedback, type PrFeedbackEntry } from '@aidev/contracts';
import { useState } from 'react';
import { hiddenCount } from '../../components/hidden-chars.ts';

/** Đúng một bản của một góp ý: bị sửa trên GitHub thì là bản khác, phải đọc và chọn lại. */
export const entryKey = ({ item }: PrFeedbackEntry): string => `${item.contentHash} ${item.id}`;

/** Đã giao rồi bị sửa trên GitHub thì tính như góp ý mới (AC-03-29). */
export const needsLook = ({ item, given }: PrFeedbackEntry): boolean => isNewFeedback({ item, given: given?.changed ? null : given });

/** Bản đã đổi từ lúc giao thì người dùng phải tự chọn lại. */
export const isPreselected = (e: PrFeedbackEntry): boolean => e.given === null && isNewFeedback(e) && hiddenCount(`${e.item.author}${e.item.body}${e.item.at?.path ?? ''}`) === 0;

export interface Picks {
  /** Các bản đã có lúc mở màn. Góp ý tới sau không được chọn sẵn, vì người dùng có thể chưa đọc. */
  seen: ReadonlySet<string>;
  choices: ReadonlyMap<string, boolean>;
  note: string;
  newPr: boolean;
  /** Mã khung của lần giao này (`PrFrameIdSchema`): chữ xem trước và lệnh giao dùng cùng một mã. */
  frameId: string;
}

const newFrameId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
const none = (): Picks => ({ seen: new Set(), choices: new Map(), note: '', newPr: false, frameId: newFrameId() });

export const isPicked = ({ seen, choices }: Picks, e: PrFeedbackEntry): boolean => choices.get(entryKey(e)) ?? (seen.has(entryKey(e)) && isPreselected(e));

export function usePicks() {
  const [picks, setPicks] = useState(none);
  const patch = (p: Partial<Picks>) => setPicks((old) => ({ ...old, ...p }));
  return {
    picks,
    patch,
    start: (entries: readonly PrFeedbackEntry[]) => patch({ seen: new Set(entries.map(entryKey)), frameId: newFrameId() }),
    renewFrame: () => patch({ frameId: newFrameId() }),
    pick: (e: PrFeedbackEntry, on: boolean) => setPicks((old) => ({ ...old, choices: new Map(old.choices).set(entryKey(e), on) })),
    reset: () => setPicks(none()),
  };
}
