// Hộp thoại của cây: đổi tên (F2 / menu) và xác nhận Huỷ / Lưu trữ session đang chạy (F01 R8, AC-01-06).
// Danh sách Chats dùng lại (F04 R8): tiêu đề hộp đổi tên và chữ hộp xác nhận theo chat.
import { SessionTitleSchema } from '@aidev/contracts';
import { AlertDialog, Dialog } from 'radix-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { tKey } from '../../../i18n/keys.ts';
import '../common/controls.css';

/** Đủ cho hộp thoại: chỉ cần tiêu đề hiện tại (session của cây hoặc mục chat). */
export interface TitledItem {
  title: string;
}

export interface RenameDialogProps {
  node: TitledItem;
  /** Khoá i18n đủ namespace của tiêu đề hộp; mặc định "Đổi tên session". */
  heading?: string;
  onSave(title: string): void;
  onClose(): void;
}

export function RenameDialog({ node, heading = tKey('f01:rename.title'), onSave, onClose }: RenameDialogProps) {
  const { t } = useTranslation(['f01', 'f04']);
  const [title, setTitle] = useState(node.title);
  const parsed = SessionTitleSchema.safeParse(title);
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="dlg-overlay" />
        <Dialog.Content className="dlg-content">
          <Dialog.Title className="dlg-title">{t(heading)}</Dialog.Title>
          <Dialog.Description className="visually-hidden">{t('rename.description', { title: node.title })}</Dialog.Description>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (parsed.success) onSave(parsed.data);
            }}
          >
            <input className="st-input" aria-label={t('rename.input')} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
            <div className="dlg-actions">
              <Dialog.Close asChild>
                <button type="button" className="sh-btn">
                  {t('dialog.cancel')}
                </button>
              </Dialog.Close>
              <button type="submit" className="sh-btn" disabled={!parsed.success}>
                {t('rename.save')}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export type ConfirmKind = 'stop' | 'archiveRunning' | 'archiveChat';

/** Tiền tố khoá i18n của từng hộp xác nhận (`.title`, `.body`, `.cancel`, `.confirm`). */
const CONFIRM_PREFIX: Record<ConfirmKind, string> = {
  stop: 'f01:confirm.stop',
  archiveRunning: 'f01:confirm.archiveRunning',
  archiveChat: 'f04:list.confirmArchive',
};

export function ConfirmDialog({ kind, node, onConfirm, onClose }: { kind: ConfirmKind; node: TitledItem; onConfirm(): void; onClose(): void }) {
  const { t } = useTranslation(['f01', 'f04']);
  const p = CONFIRM_PREFIX[kind];
  return (
    <AlertDialog.Root open onOpenChange={(open) => !open && onClose()}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="dlg-overlay" />
        <AlertDialog.Content className="dlg-content">
          <AlertDialog.Title className="dlg-title">{t(`${p}.title`)}</AlertDialog.Title>
          <AlertDialog.Description>{t(`${p}.body`, { title: node.title })}</AlertDialog.Description>
          <div className="dlg-actions">
            <AlertDialog.Cancel asChild>
              <button type="button" className="sh-btn">
                {t(`${p}.cancel`)}
              </button>
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild>
              <button type="button" className="sh-btn sh-btn-danger" onClick={onConfirm}>
                {t(`${p}.confirm`)}
              </button>
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
