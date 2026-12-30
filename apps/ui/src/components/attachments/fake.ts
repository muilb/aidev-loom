// Engine giả cho đính kèm: nhận loại theo nội dung như engine thật, đủ cho màn hình và test.
import { ApiFailure, apiError, ATTACHMENT_ERROR_REASONS, type ApiOutput, type Attachment, type AttachmentErrorReason } from '@aidev/contracts';
import type { FakeEngine } from '../../dev/fake-engine.ts';
import { imageHead } from './image-head.ts';

/** `refuse`: tên file → lý do engine không nhận, khi chưa chọn bảng mã. */
export function registerFakeAttachments(engine: FakeEngine, refuse: Partial<Record<string, AttachmentErrorReason>> = {}): Map<string, ApiOutput<'attachment.get'>> {
  const drafts = new Map<string, ApiOutput<'attachment.get'>>();
  let n = 0;
  engine.handle('attachment.add', ({ name, data, encoding }) => {
    const reason = ATTACHMENT_ERROR_REASONS.find((r) => r === refuse[name]);
    if (reason && encoding === undefined) throw new ApiFailure(apiError('validation_failed', reason, { reason }));
    const id = `01J00000000000000000ATT${String(++n).padStart(3, '0')}`;
    const head = imageHead(data);
    if (head) {
      const attachment: Attachment = { id, name, bytes: data.length, kind: 'image', mediaType: head.type === 'jpeg' ? 'image/jpeg' : 'image/png', width: head.width, height: head.height };
      drafts.set(id, { kind: 'image', attachment, data });
      return { attachment };
    }
    const raw = new TextDecoder(encoding ?? 'utf-8').decode(data);
    let masked = 0;
    const text = raw.replace(/key-\w+/g, () => (masked++, '[REDACTED]'));
    const attachment: Attachment = { id, name, bytes: data.length, kind: 'text', mediaType: 'text/plain', chars: text.length, masked, encoding: encoding ?? 'utf-8' };
    drafts.set(id, { kind: 'text', attachment, text });
    return { attachment };
  });
  engine.handle('attachment.copy', ({ ids }) => {
    const found = ids.flatMap((id) => drafts.get(id) ?? []);
    const attachments = found.map((sent) => {
      const attachment = { ...sent.attachment, id: `01J00000000000000000ATT${String(++n).padStart(3, '0')}` };
      drafts.set(attachment.id, { ...sent, attachment } as ApiOutput<'attachment.get'>);
      return attachment;
    });
    return { attachments, gone: found.length === ids.length ? [] : ['đã dọn'] };
  });
  engine.handle('attachment.get', ({ id }) => {
    const draft = drafts.get(id);
    if (!draft) throw new ApiFailure(apiError('not_found', 'attachment'));
    return draft;
  });
  engine.handle('attachment.remove', ({ id }) => (drafts.delete(id), { ok: true }));
  return drafts;
}
