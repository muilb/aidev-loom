// Hỏi trước khi bỏ bản nháp chưa lưu lần nào (F05 R2; T-05-28): không có bản đã lưu để quay về.
import { AlertDialog } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { DialogFrame } from '../../../components/DialogFrame.tsx';

export interface DiscardDialogProps {
  open: boolean;
  onClose(): void;
  onConfirm(): void;
  /** Chỉ gọi khi ô soạn còn đó, tức người dùng chọn soạn tiếp. */
  onReturnFocus(): void;
}

export function DiscardDialog({ open, onClose, onConfirm, onReturnFocus }: DiscardDialogProps) {
  const { t } = useTranslation('f05');
  return (
    <AlertDialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogFrame confirm danger title={t('discard.title')} description={t('discard.about')} cancel={t('discard.cancel')} submit={t('discard.submit')} onSubmit={onConfirm} onReturnFocus={onReturnFocus} />
    </AlertDialog.Root>
  );
}
