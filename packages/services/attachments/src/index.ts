// @aidev/service-attachments — ảnh và file chữ người dùng đính kèm (F18, ADR-032): trần 700 dòng, mức rủi ro 2. Lõi hỏi gói này qua cổng.
import { ApiFailure, apiError } from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';
import type { Drafts } from './drafts.ts';

export { createDrafts, MAX_DRAFTS, type Draft, type Drafts, type DraftsDeps } from './drafts.ts';

/** Lệnh của bản nháp. `attachment.get` của đính kèm đã gửi và `attachment.copy` đến cùng bảng `session_inputs` (T-18-05). */
export function registerAttachmentHandlers(router: KernelRouter, { drafts }: { drafts: Drafts }): void {
  router.handle('attachment.add', (input) => ({ attachment: drafts.add(input) }));
  router.handle('attachment.remove', ({ id }) => {
    drafts.remove(id);
    return { ok: true as const };
  });
  router.handle('attachment.get', ({ id }) => {
    const attachment = drafts.get(id)?.attachment;
    const data = drafts.read(id);
    if (!attachment || !data) throw new ApiFailure(apiError('not_found', 'không có đính kèm này'));
    return attachment.kind === 'image' ? { kind: 'image', attachment, data } : { kind: 'text', attachment, text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(data) };
  });
}
