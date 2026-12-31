// Bỏ bản nháp ở engine. Engine giữ có hạn cho cả app (F18 R18), nên nơi nào thôi giữ các ô thì phải bỏ bản nháp của chúng.
import type { EngineTransport } from '../../engine/transport.ts';
import { readyOnes, type AttachmentItem } from './items.ts';

/** Ô đang đọc dở không có ở đây: ô nhập gỡ đi thì `useReadQueue` tự bỏ kết quả của nó. Bản nháp đã gửi thì engine không làm gì. */
export function discardAttachments(engine: EngineTransport, items: readonly AttachmentItem[]): void {
  for (const { id } of readyOnes(items)) void engine.call('attachment.remove', { id }).catch(() => undefined);
}
