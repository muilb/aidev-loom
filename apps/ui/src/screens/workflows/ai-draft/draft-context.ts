// Việc làm được với khối workflow nháp trong hội thoại (F04 R12, F05 R12); chỉ chat có project mới có. `null` = khối chỉ là chữ.
import type { WorkflowDraftBlock } from '@aidev/contracts';
import { createContext, type RefObject } from 'react';
import type { DraftRef } from './draft-ref.ts';

export interface WorkflowDraftActions {
  /** Chat đang rảnh, nhận tin mới. */
  canSend: boolean;
  /** Agent đang trả lời: chưa mở được khối, vì câu trả lời đó có thể mang khối mới hơn. */
  answering: boolean;
  /** Gửi một tin "Soạn workflow"; ném lỗi engine khi không gửi được. */
  ask(text: string): Promise<void>;
  /** Mở màn xem nháp. */
  open?(draft: WorkflowDraftBlock, at: Omit<DraftRef, 'sessionId'>): void;
  /** Màn xem nháp vừa đóng: nút mở nhận lại focus rồi đặt về false. */
  returnFocus?: RefObject<boolean>;
}

export const WorkflowDraftContext = createContext<WorkflowDraftActions | null>(null);
