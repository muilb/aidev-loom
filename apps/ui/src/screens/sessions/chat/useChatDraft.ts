// Tin đang soạn của từng chat: chữ, đính kèm, lỗi của lần gửi vừa rồi. Qua chat khác rồi quay lại thì còn nguyên; gửi lỗi sau khi đã rời
// chat thì nội dung vẫn về đúng chat đó. Chỉ ở bộ nhớ cửa sổ. Kho riêng, không phải kho của App, vì đóng cửa sổ hỏi theo số bản nháp
// cài đặt chưa lưu trong kho đó.
import type { Id } from '@aidev/contracts';
import { type AttachmentItem, discardAttachments } from '../../../components/attachments/index.ts';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import type { EngineTransport } from '../../../engine/transport.ts';
import { createDraftStore, type Draft, type DraftStore, useDraft } from '../../../shell/drafts.ts';

const stores = new WeakMap<EngineTransport, DraftStore>();

function storeOf(engine: EngineTransport): DraftStore {
  const store = stores.get(engine) ?? createDraftStore();
  stores.set(engine, store);
  return store;
}

/** Chat lưu trữ rồi thì không còn thấy trong danh sách, mà file chờ gửi vẫn chiếm chỗ ở engine: bỏ các file, giữ chữ đang gõ. */
export function dropChatFiles(engine: EngineTransport, sessionId: Id): void {
  const store = storeOf(engine);
  const key = `${sessionId}/attachments`;
  discardAttachments(engine, (store.get(key) as readonly AttachmentItem[] | undefined) ?? []);
  store.clear(key);
}

export function useChatDraft<T>(sessionId: Id, part: 'text' | 'attachments' | 'error', empty: T): Draft<T> {
  return useDraft(`${sessionId}/${part}`, empty, storeOf(useEngine()));
}
