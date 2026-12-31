// Hộp hỏi lý do, bắt buộc nhập: "Trả lại" (F17 R9) và "Cần sửa" (R22); T-17-23.
import { CARD_LIMITS } from '@aidev/contracts';
import { Dialog } from 'radix-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogField } from '../../components/DialogField.tsx';
import { DialogFrame } from '../../components/DialogFrame.tsx';

export interface ReasonDialogProps {
  title: string;
  hint: string;
  label: string;
  submit: string;
  pending: boolean;
  error: string | undefined;
  onSubmit(reason: string): void;
  onClose(): void;
}

export function ReasonDialog({ title, hint, label, submit, pending, error, onSubmit, onClose }: ReasonDialogProps) {
  const { t, i18n } = useTranslation('f17');
  const [reason, setReason] = useState('');
  const tooLong = reason.length > CARD_LIMITS.reason;
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogFrame title={title} description={hint} cancel={t('action.cancel')} submit={submit} blocked={pending || tooLong || reason.trim() === ''} error={error} onSubmit={() => onSubmit(reason)}>
        <DialogField label={label} error={tooLong ? t('action.reasonError', { max: CARD_LIMITS.reason.toLocaleString(i18n.language) }) : undefined}>
          {(control) => <textarea {...control} rows={5} value={reason} onChange={(e) => setReason(e.target.value)} />}
        </DialogField>
      </DialogFrame>
    </Dialog.Root>
  );
}
