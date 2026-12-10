// Settings › Bảo mật › Khoá audit (F12 R12b, T-12-13; AC-12-35, AC-12-36 UI) qua bridge `window.aidev.audit`:
// trạng thái, mã khoá đang dùng, ngày tạo, số khoá — không bao giờ có vật liệu khoá (bridge không trả).
// `ok` → "Xoay khoá audit" (xác nhận) → `rotateKey()`; `active_key_lost` → "Tạo khoá mới" (xác nhận nêu hậu quả) →
// `resetKey('user_confirmed')`; `no_safe_storage` → chỉ báo lỗi + hướng xử lý. Xong thao tác: hiện `state()` trả về.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertDialog } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { toApiError, type AuditBridgeState } from '../../engine/transport.ts';
import { getAuditBridge, type AuditApi } from './audit-bridge.ts';

export const AUDIT_STATE_KEY = ['audit.state', {}] as const;
/** Lý do gửi kèm `resetKey` (mã ngắn theo 01 §4). */
export const RESET_REASON = 'user_confirmed';

function ConfirmAction({ kind, disabled, onConfirm }: { kind: 'rotate' | 'reset'; disabled: boolean; onConfirm(): void }) {
  const { t } = useTranslation('f12');
  return (
    <AlertDialog.Root>
      <AlertDialog.Trigger asChild>
        <button type="button" disabled={disabled}>
          {t(`security.auditKey.${kind}.action`)}
        </button>
      </AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="st-overlay" />
        <AlertDialog.Content className="st-dialog">
          <AlertDialog.Title>{t(`security.auditKey.${kind}.title`)}</AlertDialog.Title>
          <AlertDialog.Description>{t(`security.auditKey.${kind}.body`)}</AlertDialog.Description>
          <div className="st-actions">
            <AlertDialog.Cancel asChild>
              <button type="button">{t('security.auditKey.cancel')}</button>
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild>
              <button type="button" className="st-primary" onClick={onConfirm}>
                {t(`security.auditKey.${kind}.confirm`)}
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

function AuditKeyBody({ bridge }: { bridge: AuditApi }) {
  const { t } = useTranslation('f12');
  const qc = useQueryClient();
  const q = useQuery({ queryKey: AUDIT_STATE_KEY, queryFn: () => bridge.state() });
  const op = useMutation({
    mutationFn: (kind: 'rotate' | 'reset') => (kind === 'rotate' ? bridge.rotateKey() : bridge.resetKey(RESET_REASON)),
    onSuccess: (state) => qc.setQueryData(AUDIT_STATE_KEY, state),
  });
  if (q.isPending) return <p role="status">{t('common:status.loading')}</p>;
  if (q.isError) return <p className="st-error">{t('settings.loadError', { code: toApiError(q.error).code })}</p>;
  const s = q.data;
  return (
    <>
      <p className={s.status === 'ok' ? undefined : 'st-error'} role={s.status === 'ok' ? undefined : 'alert'}>
        <strong>{t(`security.auditKey.status.${s.status}`)}</strong>
      </p>
      {s.status !== 'ok' && <p className="st-hint">{t(`security.auditKey.hint.${s.status}`)}</p>}
      {s.status === 'no_safe_storage' ? null : <KeyFacts state={s} />}
      <p className="st-hint">{t('security.auditKey.noMaterial')}</p>
      {s.status === 'ok' && <ConfirmAction kind="rotate" disabled={op.isPending} onConfirm={() => op.mutate('rotate')} />}
      {s.status === 'active_key_lost' && <ConfirmAction kind="reset" disabled={op.isPending} onConfirm={() => op.mutate('reset')} />}
      <span className="st-hint" role="status">
        {op.isPending
          ? t('common:status.loading')
          : op.isError
            ? t('security.auditKey.error', { code: toApiError(op.error).code })
            : op.isSuccess
              ? t(`security.auditKey.${op.variables}.done`)
              : ''}
      </span>
    </>
  );
}

export function AuditKeySection() {
  const { t } = useTranslation('f12');
  const bridge = getAuditBridge();
  return (
    <section className="st-group" aria-labelledby="st-audit-key-title">
      <h3 id="st-audit-key-title">{t('security.auditKey.title')}</h3>
      {bridge ? <AuditKeyBody bridge={bridge} /> : <p className="st-hint">{t('security.auditKey.desktopOnly')}</p>}
    </section>
  );
}
