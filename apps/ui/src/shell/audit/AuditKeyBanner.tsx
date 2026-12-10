// Banner toàn app khi khoá audit hỏng (F12 R12b, F13 R4b, AC-13-11 UI, AC-12-42; T-16-17):
//   - `active_key_lost`: báo engine ngừng ghi event + nút "Tạo khoá mới" → hộp xác nhận nói rõ hậu quả, lý do bắt buộc
//     (không rỗng sau khi bỏ khoảng trắng, ≤ 500 ký tự) → `resetKey(lý do)`.
//   - `no_safe_storage`: chỉ báo lỗi + hướng xử lý (không có nút tạo khoá) + mở Settings › Bảo mật.
//   - Command trả `audit_unavailable` → mở Settings › Bảo mật, đọc lại trạng thái.
import { AlertDialog } from 'radix-ui';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useShell } from '../context.tsx';
import { RESET_REASON_MAX, resetReason, useAuditKey, useAuditUnavailableListener } from './useAuditKey.ts';

const SECURITY = 'security';

export function AuditKeyBanner() {
  const { t } = useTranslation('f16');
  const shell = useShell();
  const audit = useAuditKey();
  const [dialog, setDialog] = useState(false);
  useAuditUnavailableListener(() => {
    shell.navigate('settings', SECURITY);
    audit.refresh();
  });

  const status = audit.state?.status;
  if (status !== 'active_key_lost' && status !== 'no_safe_storage') return null;
  const lost = status === 'active_key_lost';
  return (
    <section className="shell-banner shell-banner-error" aria-labelledby="shell-banner-audit">
      <span className="shell-banner-mark" aria-hidden="true">
        {'⛔'}
      </span>
      <p id="shell-banner-audit" className="shell-banner-text" role="alert">
        {t(lost ? 'auditKey.lost' : 'auditKey.noSafeStorage')}
      </p>
      {lost ? (
        <button type="button" className="shell-banner-action" onClick={() => setDialog(true)}>
          {t('auditKey.reset')}
        </button>
      ) : null}
      <button type="button" className="shell-banner-action" onClick={() => shell.navigate('settings', SECURITY)}>
        {t('auditKey.openSettings')}
      </button>
      {dialog ? <ResetKeyDialog onReset={audit.reset} onClose={() => setDialog(false)} /> : null}
    </section>
  );
}

function ResetKeyDialog({ onReset, onClose }: { onReset(reason: string): Promise<void>; onClose(): void }) {
  const { t } = useTranslation('f16');
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const reasonId = useId();
  const reason = resetReason(input);
  const confirm = (): void => {
    if (!reason || busy) return;
    setBusy(true);
    setFailed(false);
    onReset(reason).then(onClose, () => {
      setBusy(false);
      setFailed(true);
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
              {t('auditKey.dialog.failed')}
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
