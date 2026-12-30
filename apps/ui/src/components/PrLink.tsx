// Link PR (thẻ: F17 R19; góp ý: F10 R13): mở bằng trình duyệt mặc định qua bridge như `GitLine`, vì cửa sổ app chặn mọi điều hướng ra ngoài.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { viaShell } from '../engine/shell-bridge.ts';
import { toApiError } from '../engine/transport.ts';
import { visibleName } from '../screens/sessions/common/visibleText.ts';

const REASONS = new Set(['no_shell', 'url_not_allowed', 'open_failed']);

export function PrLink({ url }: { url: string }) {
  const { t } = useTranslation('f03');
  const [error, setError] = useState<string | null>(null);
  const open = async () => {
    setError(null);
    try {
      await viaShell((s) => s.openExternal(url));
    } catch (err) {
      const { code, reason } = toApiError(err);
      setError(reason && REASONS.has(reason) ? t(`header.git.error.${reason}`) : t('header.actionFailed', { code }));
    }
  };
  return (
    <>
      <a
        href={url}
        onClick={(e) => {
          e.preventDefault();
          void open();
        }}
      >
        {visibleName(url)}
      </a>
      {error !== null && <span className="sh-error-line" role="alert">{error}</span>}
    </>
  );
}
