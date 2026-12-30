// Nối service-attachments (F18): bản nháp ở `tmp/attachments/`, đính kèm đã gửi ở `sessions/<id>/inputs/`.
import path from 'node:path';
import { type KernelRouter, newId } from '@aidev/kernel';
import { attachmentCleanup, createDrafts, createSentStore, registerAttachmentHandlers } from '@aidev/service-attachments';

/** Dựng sổ bản nháp là xoá luôn bản nháp sót lại của lần mở app trước (R18). Đính kèm đã gửi thì quét nền file không còn dòng nào dùng (R19). */
export function registerAttachments(router: KernelRouter, { home, onError, onClose }: { home: string; onError: (err: unknown) => void; onClose?: ((stop: () => void) => void) | undefined }): void {
  const { db, now } = router.services;
  const drafts = createDrafts({ dir: path.join(home, 'tmp', 'attachments'), newId: () => newId(now()), onError });
  registerAttachmentHandlers(router, { drafts, sent: createSentStore({ db, now, home, drafts }) });
  if (!onClose) return;
  let closed = false;
  onClose(() => void (closed = true));
  void attachmentCleanup({ db, home, onError }).sweep(() => closed);
}
