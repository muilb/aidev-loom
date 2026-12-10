// Hộp thoại của cây: đổi tên (F2 / menu) và xác nhận Huỷ / Lưu trữ session đang chạy (F01 R8, AC-01-06).
import { SessionTitleSchema, type SessionNode } from '@aidev/contracts';
import { AlertDialog, Dialog } from 'radix-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import '../common/controls.css';

export function RenameDialog({ node, onSave, onClose }: { node: SessionNode; onSave(title: string): void; onClose(): void }) {
  const { t } = useTranslation('f01');
  const [title, setTitle] = useState(node.title);
  const parsed = SessionTitleSchema.safeParse(title);
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="dlg-overlay" />
        <Dialog.Content className="dlg-content">
          <Dialog.Title className="dlg-title">{t('rename.title')}</Dialog.Title>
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

export type ConfirmKind = 'stop' | 'archiveRunning';

export function ConfirmDialog({ kind, node, onConfirm, onClose }: { kind: ConfirmKind; node: SessionNode; onConfirm(): void; onClose(): void }) {
  const { t } = useTranslation('f01');
  return (
    <AlertDialog.Root open onOpenChange={(open) => !open && onClose()}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="dlg-overlay" />
        <AlertDialog.Content className="dlg-content">
          <AlertDialog.Title className="dlg-title">{t(`confirm.${kind}.title`)}</AlertDialog.Title>
          <AlertDialog.Description>{t(`confirm.${kind}.body`, { title: node.title })}</AlertDialog.Description>
          <div className="dlg-actions">
            <AlertDialog.Cancel asChild>
              <button type="button" className="sh-btn">
                {t(`confirm.${kind}.cancel`)}
              </button>
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild>
              <button type="button" className="sh-btn sh-btn-danger" onClick={onConfirm}>
                {t(`confirm.${kind}.confirm`)}
              </button>
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
