// Dòng báo ở khung khi engine bị ngắt (F16 R29) hoặc mở lâu vì đang chép dữ liệu cũ (R32): mọi cửa sổ (chính, project, cửa sổ phụ session) cùng một dòng. Chỉ vẽ:
// trạng thái và "Thử lại" lấy từ `useEngineConnection()`. Engine chạy lại → tự mất. Không có bridge → không bao giờ hiện.
import { useTranslation } from 'react-i18next';
import { useEngineConnection } from '../engine/connection.tsx';

const TEXT = { restarting: 'engineDown.restarting', gave_up: 'engineDown.gaveUp', data_too_new: 'engineDown.dataTooNew', copying: 'oldData.copying' } as const;

export function EngineDownBanner() {
  const { t } = useTranslation('f16');
  const { banner, restart } = useEngineConnection();
  if (banner === null) return null;
  const stopped = banner === 'gave_up' || banner === 'data_too_new';
  return (
    <section className={stopped ? 'shell-banner shell-banner-error' : 'shell-banner'} aria-label={t(banner === 'copying' ? 'oldData.label' : 'engineDown.label')}>
      <span className="shell-banner-mark" aria-hidden="true">
        {stopped ? '⛔' : banner === 'copying' ? '⏳' : '⚠'}
      </span>
      <p className="shell-banner-text" role={stopped ? 'alert' : 'status'}>
        {t(TEXT[banner])}
      </p>
      {/* Dữ liệu do bản app mới hơn ghi: mở lại engine cũng vẫn vậy, nên không có "Thử lại". */}
      {banner === 'gave_up' ? (
        <button type="button" className="shell-banner-action" onClick={restart}>
          {t('engineDown.retry')}
        </button>
      ) : null}
    </section>
  );
}
