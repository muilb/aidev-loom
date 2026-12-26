// Mảnh hiển thị dùng chung cho mọi chỗ "đang chờ" ở màn Sessions: vòng quay và đồng hồ. Đồng hồ là component riêng để
// chỉ nó vẽ lại mỗi giây.
import { useTranslation } from 'react-i18next';
import { formatElapsed, useNow } from '../common/useNow.ts';
import './live.css';

export function Spinner() {
  return <span className="lv-spin" aria-hidden="true" />;
}

/** Thời gian từ `since` tới giờ. Không đặt trong live region: trình đọc màn hình sẽ đọc lại mỗi giây. */
export function ElapsedSince({ since }: { since: number }) {
  const { t } = useTranslation('f03');
  const now = useNow(true);
  return (
    <span className="lv-time">
      <span className="visually-hidden">{t('live.elapsed')} </span>
      {formatElapsed(now - since)}
    </span>
  );
}
