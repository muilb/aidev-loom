// Việc làm được với khối thẻ nháp trong hội thoại (F17 R43, R44); chỉ chat có project mới có. `null` = khối chỉ là chữ.
import type { DraftCard, DraftSource, TableCard } from '@aidev/contracts';
import { createContext, type RefObject } from 'react';

/** Thẻ agent soạn, hoặc thẻ đổi từ một hàng của bảng (R42). */
export type DraftItem = DraftCard | TableCard;
export const fromTable = (c: DraftItem): c is TableCard => 'draft' in c;

export interface OpenedDrafts {
  source: DraftSource;
  cards: readonly DraftItem[];
  /** Khối mới nhất của chat; khối cũ chỉ xem. */
  latest: boolean;
  /** Mã băm của các thẻ đổi từ bảng: ghép lại cột thì chữ đã sửa của lần ghép trước không đè lên. */
  version?: string;
}

export interface DraftActions {
  sessionId: string;
  /** Chat đang rảnh, nhận tin mới. */
  canSend: boolean;
  /** Gửi một tin "Soạn thẻ"; ném lỗi engine khi không gửi được. */
  ask(text: string): Promise<void>;
  /** Agent đang trả lời: chưa mở được khối, vì câu trả lời đó có thể mang khối mới hơn. */
  answering?: boolean;
  /** Mở màn thẻ nháp. */
  open?(drafts: OpenedDrafts): void;
  /** Màn thẻ nháp vừa đóng của khối nào: nút mở của khối đó nhận lại focus rồi xoá giá trị này. */
  returnTo?: RefObject<DraftSource | null>;
}

export const DraftActionsContext = createContext<DraftActions | null>(null);
