// @aidev/service-attachments — ảnh và file chữ người dùng đính kèm (F18, ADR-032): trần 700 dòng, mức rủi ro 2. Lõi hỏi gói này qua cổng.
import fs from 'node:fs';
import { ApiFailure, apiError, type Attachment, ATTACHMENT_CLEANED } from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';
import type { Drafts } from './drafts.ts';
import type { SentStore } from './store.ts';

export { type AttachmentCleanup, attachmentCleanup } from './cleanup.ts';
export { createDrafts, type Draft, type Drafts, type DraftsDeps } from './drafts.ts';
export { createSentStore, type SentAttachment, type SentStore, type SentStoreDeps } from './store.ts';

const shown = (attachment: Attachment, data: Uint8Array) =>
  (attachment.kind === 'image' ? { kind: 'image' as const, attachment, data: new Uint8Array(data) } : { kind: 'text' as const, attachment, text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(data) });

/** `attachment.get` xem được cả bản nháp lẫn đính kèm đã gửi; lệnh xoá chỉ chạm bản nháp. */
export function registerAttachmentHandlers(router: KernelRouter, { drafts, sent }: { drafts: Drafts; sent: SentStore }): void {
  router.handle('attachment.add', (input) => ({ attachment: drafts.add(input) }));
  router.handle('attachment.copy', ({ ids }) => sent.copy(ids));
  router.handle('attachment.remove', ({ id }) => {
    drafts.remove(id);
    return { ok: true as const };
  });
  router.handle('attachment.get', ({ id }) => {
    const draft = drafts.get(id);
    if (draft) return shown(draft.attachment, fs.readFileSync(draft.file));
    const old = sent.get(id);
    if (!old) throw new ApiFailure(apiError('not_found', 'không có đính kèm này'));
    const data = sent.read(old);
    if (!data) throw new ApiFailure(apiError('not_found', 'file đính kèm không còn', { reason: ATTACHMENT_CLEANED }));
    return shown(old.attachment, data);
  });
}
