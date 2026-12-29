// Settings › Bảo mật › Khoá audit (F12 R12b, T-12-13; AC-12-35, AC-12-36 UI) qua bridge `window.aidev.audit`:
// trạng thái, mã khoá đang dùng, ngày tạo, số khoá — không bao giờ có vật liệu khoá (bridge không trả).
// Trạng thái dùng chung với banner của khung (`useAuditKeyState`, T-16-17). `ok` → "Xoay khoá audit" (xác nhận) →
// `rotateKey()` rồi `useAuditKeyRefresh()` (khung + Settings cùng thấy khoá mới); `active_key_lost` → "Tạo khoá mới"
// mở hộp chung của khung (`useAuditKeyReset().open()`: lý do viết tự do, AC-12-42); `no_safe_storage` → chỉ báo lỗi.
import { useMutation } from '@tanstack/react-query';
import { AlertDialog } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { isEngineUnavailable, toApiError, type AuditBridgeState } from '../../engine/transport.ts';
import { useAuditKeyRefresh, useAuditKeyReset, useAuditKeyState } from '../../shell/audit/AuditKeyProvider.tsx';
import { auditBridge, type AuditBridge } from '../../shell/audit/useAuditKey.ts';
function RotateAction({ disabled, onConfirm }: { disabled: boolean; onConfirm(): void }) {
  const { t } = useTranslation('f12');
  return (
    <AlertDialog.Root>
      <AlertDialog.Trigger asChild>
        <button type="button" className="sh-btn" disabled={disabled}>
          {t('security.auditKey.rotate.action')}
        </button>
      </AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="st-overlay" />
        <AlertDialog.Content className="st-dialog">
          <AlertDialog.Title>{t('security.auditKey.rotate.title')}</AlertDialog.Title>
          <AlertDialog.Description>{t('security.auditKey.rotate.body')}</AlertDialog.Description>
          <div className="st-actions">
            <AlertDialog.Cancel asChild>
              <button type="button">{t('security.auditKey.cancel')}</button>
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild>
              <button type="button" className="st-primary" onClick={onConfirm}>
                {t('security.auditKey.rotate.confirm')}
              </button>
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

function KeyFacts({ state }: { state: AuditBridgeState }) {
  const { t, i18n } = useTranslation('f12');
  const created = state.createdAt ? new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(state.createdAt)) : '—';
  return (
    <dl className="st-facts">
      <dt>{t('security.auditKey.keyId')}</dt>
      <dd>
        <code>{state.activeKeyId ?? '—'}</code>
      </dd>
      <dt>{t('security.auditKey.createdAt')}</dt>
      <dd>{created}</dd>
      <dt>{t('security.auditKey.keyCount')}</dt>
      <dd>{state.keyCount}</dd>
    </dl>
  );
}

function AuditKeyBody({ bridge }: { bridge: AuditBridge }) {
  const { t } = useTranslation('f12');
  const s = useAuditKeyState();
  const refresh = useAuditKeyRefresh();
  const reset = useAuditKeyReset();
  const op = useMutation({ mutationFn: () => bridge.rotateKey(), onSuccess: () => refresh() });
  if (!s) return <p role="status">{t('common:status.loading')}</p>;
  return (
    <>
      <p className={s.status === 'ok' ? undefined : 'st-error'} role={s.status === 'ok' ? undefined : 'alert'}>
        <strong>{t(`security.auditKey.status.${s.status}`)}</strong>
      </p>
      {s.status !== 'ok' && <p className="st-hint">{t(`security.auditKey.hint.${s.status}`)}</p>}
      {s.status === 'no_safe_storage' ? null : <KeyFacts state={s} />}
      <p className="st-hint">{t('security.auditKey.noMaterial')}</p>
      {s.status === 'ok' && <RotateAction disabled={op.isPending} onConfirm={() => op.mutate()} />}
      {s.status === 'active_key_lost' && (
        <button type="button" className="sh-btn" onClick={() => reset.open()}>
          {t('f16:auditKey.reset')}
        </button>
      )}
      <span className="st-hint" role="status">
        {op.isPending
          ? t('common:status.loading')
          : op.isError
            ? isEngineUnavailable(op.error)
              ? t('f16:auditKey.engineDown')
              : t('security.auditKey.error', { code: toApiError(op.error).code })
            : op.isSuccess
              ? t('security.auditKey.rotate.done')
              : ''}
      </span>
    </>
  );
}

export function AuditKeySection() {
  const { t } = useTranslation('f12');
  const bridge = auditBridge();
  return (
    <section className="st-group" aria-labelledby="st-audit-key-title">
      <h3 id="st-audit-key-title">{t('security.auditKey.title')}</h3>
      {bridge ? <AuditKeyBody bridge={bridge} /> : <p className="st-hint">{t('security.auditKey.desktopOnly')}</p>}
    </section>
  );
}
