// Nối service-attachments (F18): bản nháp ở `tmp/attachments/`, đính kèm đã gửi ở `sessions/<id>/inputs/`.
import path from 'node:path';
import { type KernelRouter, newId } from '@aidev/kernel';
import { createDrafts, createSentStore, registerAttachmentHandlers } from '@aidev/service-attachments';

/** Dựng sổ bản nháp là xoá luôn bản nháp sót lại của lần mở app trước (R18). */
export function registerAttachments(router: KernelRouter, { home, onError }: { home: string; onError: (err: unknown) => void }): void {
  const { db, now } = router.services;
  const drafts = createDrafts({ dir: path.join(home, 'tmp', 'attachments'), newId: () => newId(now()), onError });
  registerAttachmentHandlers(router, { drafts, sent: createSentStore({ db, now, home, drafts }) });
}
