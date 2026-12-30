// Cổng đính kèm của lõi (F18, ADR-032), chỉ có kiểu; phần dùng cổng ở `attachments.ts`.
import type { AgentImage, AttachmentRef, Id } from '@aidev/contracts';

/** `messageNo`: `null` = theo yêu cầu của session; từ 1 = theo tin thứ mấy của chat (F18 §4.3). */
export interface AttachmentPlace {
  sessionId: Id;
  messageNo: number | null;
}

/** Một file sẵn sàng gửi. Ảnh: `image.path` là file thường trong thư mục app giữ, đúng nội dung đã nhận. */
export type AttachmentFile = { kind: 'text'; name: string; text: string } | { kind: 'image'; image: AgentImage };

/** Một đính kèm đã gửi, không có nội dung. */
export interface ListedAttachment {
  messageNo: number | null;
  /** Mang trạng thái hiện tại. */
  ref: AttachmentRef;
  hash: string;
}

export interface AttachmentPort {
  /** Gắn bản nháp. `write` ghi trong transaction của lõi và gọi `insert` ở đó, sau khi có dòng session; lỗi thì bản nháp còn nguyên. */
  send<T>(ids: readonly Id[], to: AttachmentPlace, write: (insert: () => void) => T): T;
  /** Theo thứ tự hiển thị; rỗng = không có. Một file không còn → ném, không bao giờ gửi thiếu. */
  files(at: AttachmentPlace): AttachmentFile[];
  /** Mọi đính kèm của session, kể cả file đã dọn: yêu cầu trước, rồi từng tin; mỗi phần theo thứ tự hiển thị. */
  list(sessionId: Id): readonly ListedAttachment[];
  /** Chép đính kèm của yêu cầu thành bản nháp mới, cho session tách ra (R20, R21). `gone`: tên các file không còn. */
  copy(sessionId: Id): { ids: Id[]; gone: string[] };
  /** Bỏ bản nháp; mã không còn thì bỏ qua. */
  drop(ids: readonly Id[]): void;
}

/** Đính kèm của lượt, cho bước đọc yêu cầu. */
export interface StepAttachments {
  /** File chữ trong khung và lời dẫn về ảnh, đứng ngay sau yêu cầu hoặc tin. */
  block: string;
  images: readonly AgentImage[];
  /** Prompt của bước agent, có `block` ngay sau yêu cầu hoặc tin. `config.prompt` và `turn.input` vẫn là bản không có đính kèm. */
  prompt?: string;
}
