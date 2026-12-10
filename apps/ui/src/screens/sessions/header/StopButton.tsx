// Nút Huỷ — `session.cancel` (F03 R8): xác nhận một lần; sau khi bấm, nút thành "Đang huỷ…" tới khi session về trạng thái cuối
// (engine đảm bảo ≤ 10 s, NFR-05). Lỗi `conflict` (đã kết thúc ở nơi khác) hiện theo mã lỗi, không dùng `message`.
import { TERMINAL_STATES, type ApiError, type SessionDetail } from '@aidev/contracts';
import { AlertDialog } from 'radix-ui';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';

export interface StopButtonProps {
  session: SessionDetail;
  onChanged(session: SessionDetail): void;
}

export function StopButton({ session, onChanged }: StopButtonProps) {
  const { t } = useTranslation('f03');
  const engine = useEngine();
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const ended = TERMINAL_STATES.includes(session.state);

  useEffect(() => {
    if (ended) setStopping(false);
  }, [ended]);

  const confirm = async () => {
    setStopping(true);
    setError(null);
    try {
      const out = await engine.call('session.cancel', { sessionId: session.id });
      onChanged(out.session);
    } catch (err) {
      setStopping(false);
      setError(toApiError(err));
    }
  };

  if (stopping) {
    return (
      <button type="button" className="sh-btn" disabled aria-live="polite">
        {t('header.stopping')}
      </button>
    );
  }
  return (
    <>
      <AlertDialog.Root>
        <AlertDialog.Trigger asChild>
          <button type="button" className="sh-btn sh-btn-danger">
            {t('header.stop')}
          </button>
        </AlertDialog.Trigger>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="dlg-overlay" />
          <AlertDialog.Content className="dlg-content">
            <AlertDialog.Title className="dlg-title">{t('header.stopConfirm.title')}</AlertDialog.Title>
            <AlertDialog.Description>{t('header.stopConfirm.body', { title: session.title })}</AlertDialog.Description>
            <div className="dlg-actions">
              <AlertDialog.Cancel asChild>
                <button type="button" className="sh-btn">
                  {t('header.stopConfirm.cancel')}
                </button>
              </AlertDialog.Cancel>
              <AlertDialog.Action asChild>
                <button type="button" className="sh-btn sh-btn-danger" onClick={() => void confirm()}>
                  {t('header.stopConfirm.confirm')}
                </button>
              </AlertDialog.Action>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
      {error && (
        <span className="sh-error" role="alert">
          {t('header.actionFailed', { code: error.code })}
        </span>
      )}
    </>
  );
}
