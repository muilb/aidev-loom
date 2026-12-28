// Hộp "Tạo khoá mới" (F12 R12b, AC-12-42): nói rõ hậu quả, lý do bắt buộc (không rỗng sau khi bỏ khoảng trắng,
// ≤ 500 ký tự), nút xác nhận chỉ bật khi đã có lý do → `resetKey(lý do đã trim)`. Mở qua `useAuditKeyReset()`.
import { AlertDialog } from 'radix-ui';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isEngineUnavailable } from '../../engine/transport.ts';
import { RESET_REASON_MAX, resetReason } from './useAuditKey.ts';

export function ResetKeyDialog({ onReset, onClose }: { onReset(reason: string): Promise<void>; onClose(): void }) {
  const { t } = useTranslation('f16');
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  /** Chữ báo lỗi của lần bấm gần nhất (`null` = chưa lỗi). */
  const [failed, setFailed] = useState<'auditKey.engineDown' | 'auditKey.dialog.failed' | null>(null);
  const reasonId = useId();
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
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="shell-dialog-overlay" />
        <AlertDialog.Content className="shell-dialog">
          <AlertDialog.Title className="shell-dialog-title">{t('auditKey.dialog.title')}</AlertDialog.Title>
          <AlertDialog.Description>{t('auditKey.dialog.body')}</AlertDialog.Description>
          <label htmlFor={reasonId} className="shell-dialog-label">
            {t('auditKey.dialog.reason')}
          </label>
          <textarea
            id={reasonId}
            className="shell-dialog-input"
            value={input}
            maxLength={RESET_REASON_MAX}
            rows={3}
            required
            aria-describedby={`${reasonId}-hint`}
            onChange={(e) => setInput(e.target.value)}
          />
          <p id={`${reasonId}-hint`} className="shell-dialog-hint">
            {t('auditKey.dialog.reasonHint', { max: RESET_REASON_MAX })}
          </p>
          {failed ? (
            <p className="shell-dialog-error" role="alert">
              {t(failed)}
            </p>
          ) : null}
          <div className="shell-dialog-actions">
            <AlertDialog.Cancel asChild>
              <button type="button" className="shell-banner-action" disabled={busy}>
                {t('auditKey.dialog.cancel')}
              </button>
            </AlertDialog.Cancel>
            <button type="button" className="shell-banner-action shell-dialog-danger" disabled={!reason || busy} onClick={confirm}>
              {t('auditKey.dialog.confirm')}
            </button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
