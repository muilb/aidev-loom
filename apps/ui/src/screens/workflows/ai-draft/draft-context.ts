// Việc làm được với khối workflow nháp trong hội thoại (F04 R12, F05 R12); chỉ chat có project mới có. `null` = khối chỉ là chữ.
import type { AgentChoice, Attachment, WorkflowDraftBlock } from '@aidev/contracts';
import { createContext, type RefObject } from 'react';
import type { DraftRef } from './draft-ref.ts';

/** Phần của chat mà kit đi qua AI cần (F05 R14). */
export interface KitChat {
  projectId: string;
  sessionId: string;
  /** Agent sẽ nhận tin. */
  agent: AgentChoice | null;
  /** Chat đang rảnh, nhận tin mới. */
  canSend: boolean;
  /** Tên các file đã đính kèm trong chat: tin mới trước, tối đa 100 file. Chỉ dùng để đếm file trùng tên, nên thứ tự không quan trọng. */
  attached: readonly string[];
  /** Ghép tin rồi gửi; ném lỗi engine khi không ghép hay không gửi được. */
  send(text: () => Promise<string>, attachments?: readonly Attachment[]): Promise<void>;
}

export interface WorkflowDraftActions {
  /** Chat đang rảnh, nhận tin mới. */
  canSend: boolean;
  /** Agent đang trả lời: chưa mở được khối, vì câu trả lời đó có thể mang khối mới hơn. */
  answering: boolean;
  /** Gửi một tin "Soạn workflow"; ném lỗi engine khi không gửi được. `sources`: file của repo làm quy trình có sẵn (R13, R14). */
  ask(text: string, sources?: readonly string[]): Promise<void>;
  kit?: KitChat;
  /** Mở màn xem nháp. */
  open?(draft: WorkflowDraftBlock, at: Omit<DraftRef, 'sessionId'>): void;
  /** Màn xem nháp vừa đóng: nút mở nhận lại focus rồi đặt về false. */
  returnFocus?: RefObject<boolean>;
}

export const WorkflowDraftContext = createContext<WorkflowDraftActions | null>(null);
