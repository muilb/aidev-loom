// Việc làm được với khối thẻ nháp trong hội thoại (F17 R43, R44); chỉ chat có project mới có. `null` = khối chỉ là chữ.
import type { DraftCard, DraftSource } from '@aidev/contracts';
import { createContext, type RefObject } from 'react';

export interface OpenedDrafts {
  source: DraftSource;
  cards: readonly DraftCard[];
  /** Khối mới nhất của chat; khối cũ chỉ xem. */
  latest: boolean;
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
