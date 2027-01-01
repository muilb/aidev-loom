// Nối service-attachments (F18): bản nháp ở `tmp/attachments/`, đính kèm đã gửi ở `sessions/<id>/inputs/`; lõi hỏi qua `rt.attachments`.
import path from 'node:path';
import { type AttachmentPort, type KernelRouter, newId, runtimeOf } from '@aidev/kernel';
import { attachmentCleanup, createDrafts, createSentStore, type Drafts, registerAttachmentHandlers, type SentStore } from '@aidev/service-attachments';

/** Cổng của lõi trên kho đính kèm. */
export const attachmentPort = (sent: SentStore, drafts: Pick<Drafts, 'remove'>): AttachmentPort => ({
  send: (ids, to, write) => sent.send(ids, to, write),
  files: (at) => sent.files(at),
  list: (sessionId) => sent.list(sessionId).map(({ attachment: { id, kind, name, bytes }, messageNo, hash, state }) => ({ messageNo, hash, ref: { id, kind, name, bytes, state } })),
  copy(sessionId) {
    const ids = sent.list(sessionId).filter((s) => s.messageNo === null).map((s) => s.attachment.id);
    return ids.length === 0 ? [] : sent.copy(ids).attachments.map((a) => a.id);
  },
  drop: (ids) => ids.forEach((id) => drafts.remove(id)),
});

/** Dựng sổ bản nháp là xoá luôn bản nháp sót lại của lần mở app trước (R18). Đính kèm đã gửi thì quét nền file không còn dòng nào dùng (R19). */
export function registerAttachments(
  router: KernelRouter,
  { home, onError, onClose, onDrafts }: { home: string; onError: (err: unknown) => void; onClose?: ((stop: () => void) => void) | undefined; /** Nhận kho bản nháp, cho phần tự soạn file gửi kèm (F10 R19). */ onDrafts?: ((drafts: Drafts) => void) | undefined },
): void {
  const { db, now } = router.services;
  const drafts = createDrafts({ dir: path.join(home, 'tmp', 'attachments'), newId: () => newId(now()), onError });
  const sent = createSentStore({ db, now, home, drafts });
  const rt = runtimeOf(router.services);
  if (rt) rt.attachments = attachmentPort(sent, drafts);
  registerAttachmentHandlers(router, { drafts, sent });
  onDrafts?.(drafts);
  if (!onClose) return;
  let closed = false;
  onClose(() => void (closed = true));
  void attachmentCleanup({ db, home, onError }).sweep(() => closed);
}
