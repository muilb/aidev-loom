// Hỏi trước khi huỷ thẻ (F17 R9): huỷ là trạng thái cuối, không khôi phục được.
import { Dialog } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { DialogFrame } from '../../components/DialogFrame.tsx';

export function CancelCardDialog({ code, title, onConfirm, onClose }: { code: string; title: string; onConfirm(): void; onClose(): void }) {
  const { t } = useTranslation('f17');
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogFrame title={t('cancelCard.title', { card: code })} description={t('cancelCard.description')} cancel={t('cancelCard.keep')} submit={t('cancelCard.submit')} blocked={false} onSubmit={onConfirm}>
        <bdi>{title}</bdi>
      </DialogFrame>
    </Dialog.Root>
  );
}
