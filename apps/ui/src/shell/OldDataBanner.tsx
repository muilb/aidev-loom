// Dòng báo ở cửa sổ chính khi app vừa nâng dữ liệu mà không giữ được bản cũ (F16 R32). Main nhớ tới khi thoát app, nên đóng rồi thì
// ghi lại ở máy để mở lại cửa sổ không hiện nữa.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngineConnection } from '../engine/connection.tsx';

const DISMISSED_KEY = 'aidev.oldDataNotKept.dismissed';

function lastDismissed(): string | null {
  try {
    return localStorage.getItem(DISMISSED_KEY);
  } catch {
    return null;
  }
}

export function OldDataBanner() {
  const { t } = useTranslation('f16');
  const at = useEngineConnection().connection.oldDataNotKeptAt;
  const [dismissed, setDismissed] = useState(lastDismissed);
  if (at === undefined || dismissed === String(at)) return null;
  const dismiss = (): void => {
    setDismissed(String(at));
    try {
      localStorage.setItem(DISMISSED_KEY, String(at));
    } catch {
      // không nhớ được: mở lại cửa sổ thì hiện lại
    }
  };
  return (
    <section className="shell-banner" aria-label={t('oldData.label')}>
      <span className="shell-banner-mark" aria-hidden="true">
        {'⚠'}
      </span>
      <p className="shell-banner-text" role="status">
        {t('oldData.notKept')}
      </p>
      <button type="button" className="shell-banner-close" aria-label={t('oldData.dismiss')} onClick={dismiss}>
        {'✕'}
      </button>
    </section>
  );
}
