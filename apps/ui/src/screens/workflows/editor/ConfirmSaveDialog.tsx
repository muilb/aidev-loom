// Lần Lưu đầu của một bản chưa được xác nhận (F05 R2b, R12, R14; AC-05-26, INV-21; T-05-53): Lưu cũng là xác nhận, nên phải cho xem hết chữ
// sẽ lưu trước. Huỷ thì không ghi gì.
import { AlertDialog } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { DialogFrame } from '../../../components/DialogFrame.tsx';
import { Body, HiddenText } from '../../../components/HiddenText.tsx';
import type { WorkflowText } from './yaml-text.ts';

export interface ConfirmSaveDialogProps {
  /** Đúng bản sẽ lưu; null = đóng. */
  text: WorkflowText | null;
  onClose(): void;
  onConfirm(): void;
  onReturnFocus(): void;
}

export function ConfirmSaveDialog({ text, onClose, onConfirm, onReturnFocus }: ConfirmSaveDialogProps) {
  const { t } = useTranslation('f05');
  return (
    <AlertDialog.Root open={text !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogFrame confirm stayOpen title={t('confirmSave.title')} description={t('confirmSave.about')} cancel={t('confirmSave.cancel')} submit={t('confirmSave.submit')} onSubmit={onConfirm} onReturnFocus={onReturnFocus}>
        {text?.prompts.map((p) => (
          <section key={p.path} aria-label={p.path}>
            <h4>
              <HiddenText text={p.path} />
            </h4>
            <Body text={p.text} />
          </section>
        ))}
        {text && (
          <section aria-label={t('mine.yaml')}>
            <h4>{t('mine.yaml')}</h4>
            <Body text={text.yaml} />
          </section>
        )}
      </DialogFrame>
    </AlertDialog.Root>
  );
}
