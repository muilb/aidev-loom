// Hộp "Tạo khoá mới" (F12 R12b, AC-12-42): nói rõ hậu quả, lý do bắt buộc (không rỗng sau khi bỏ khoảng trắng,
// ≤ 500 ký tự), nút xác nhận chỉ bật khi đã có lý do → `resetKey(lý do đã trim)`. Mở qua `useAuditKeyReset()`.
import { AlertDialog } from 'radix-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogField } from '../../components/DialogField.tsx';
import { DialogFrame } from '../../components/DialogFrame.tsx';
import { isEngineUnavailable } from '../../engine/transport.ts';
import { RESET_REASON_MAX, resetReason } from './useAuditKey.ts';

export function ResetKeyDialog({ onReset, onClose }: { onReset(reason: string): Promise<void>; onClose(): void }) {
  const { t } = useTranslation('f16');
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  /** Chữ báo lỗi của lần bấm gần nhất (`null` = chưa lỗi). */
  const [failed, setFailed] = useState<'auditKey.engineDown' | 'auditKey.dialog.failed' | null>(null);
  const reason = resetReason(input);
  const confirm = (): void => {
    if (!reason || busy) return;
    setBusy(true);
    setFailed(null);
    onReset(reason).then(onClose, (err: unknown) => {
      setBusy(false);
      setFailed(isEngineUnavailable(err) ? 'auditKey.engineDown' : 'auditKey.dialog.failed');
    });
  };
  return (
    <AlertDialog.Root open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogFrame
        confirm
        danger
        stayOpen
        title={t('auditKey.dialog.title')}
        description={t('auditKey.dialog.body')}
        cancel={t('auditKey.dialog.cancel')}
        submit={t('auditKey.dialog.confirm')}
        blocked={!reason || busy}
        locked={busy}
        error={failed ? t(failed) : undefined}
        onSubmit={confirm}
      >
        <DialogField label={t('auditKey.dialog.reason')} hint={t('auditKey.dialog.reasonHint', { max: RESET_REASON_MAX })}>
          {(control) => <textarea {...control} value={input} maxLength={RESET_REASON_MAX} rows={3} required onChange={(e) => setInput(e.target.value)} />}
        </DialogField>
      </DialogFrame>
    </AlertDialog.Root>
  );
}
