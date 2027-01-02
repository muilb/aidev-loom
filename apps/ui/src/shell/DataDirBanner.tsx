// Dòng báo ở cửa sổ chính khi app không đặt được quyền riêng cho thư mục dữ liệu trên Linux (F16 R33). Đóng thì ẩn tới lần mở cửa sổ sau:
// app kiểm lại mỗi lần mở, còn chưa sửa thì còn báo.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { windowBridge } from '../engine/transport.ts';

export function DataDirBanner() {
  const { t } = useTranslation('f16');
  const [dir, setDir] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    windowBridge()?.dataDirNotPrivate?.().then((d) => alive && setDir(d), () => undefined);
    return () => void (alive = false);
  }, []);
  if (dir === null) return null;
  return (
    <section className="shell-banner" aria-label={t('dataDir.label')}>
      <span className="shell-banner-mark" aria-hidden="true">
        {'⚠'}
      </span>
      <p className="shell-banner-text" role="status">
        {t('dataDir.notPrivate', { dir })}
      </p>
      <button type="button" className="shell-banner-close" aria-label={t('dataDir.dismiss')} onClick={() => setDir(null)}>
        {'✕'}
      </button>
    </section>
  );
}
