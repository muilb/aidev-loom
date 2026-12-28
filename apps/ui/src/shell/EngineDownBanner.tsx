// Dòng báo ở khung khi engine bị ngắt (F16 R29): mọi cửa sổ (chính, project, cửa sổ phụ session) cùng một dòng. Chỉ vẽ:
// trạng thái và "Thử lại" lấy từ `useEngineConnection()`. Engine chạy lại → tự mất. Không có bridge → không bao giờ hiện.
import { useTranslation } from 'react-i18next';
import { useEngineConnection } from '../engine/connection.tsx';

export function EngineDownBanner() {
  const { t } = useTranslation('f16');
  const { banner, restart } = useEngineConnection();
  if (banner === null) return null;
  const gaveUp = banner === 'gave_up';
  return (
    <section className={gaveUp ? 'shell-banner shell-banner-error' : 'shell-banner'} aria-label={t('engineDown.label')}>
      <span className="shell-banner-mark" aria-hidden="true">
        {gaveUp ? '⛔' : '⚠'}
      </span>
      <p className="shell-banner-text" role={gaveUp ? 'alert' : 'status'}>
        {t(gaveUp ? 'engineDown.gaveUp' : 'engineDown.restarting')}
      </p>
      {gaveUp ? (
        <button type="button" className="shell-banner-action" onClick={restart}>
          {t('engineDown.retry')}
        </button>
      ) : null}
    </section>
  );
}
