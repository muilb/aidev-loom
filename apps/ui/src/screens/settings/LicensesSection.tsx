// Settings › Chung › "Giấy phép thư viện" (T-16-59): mở thư mục `licenses/` của bản cài. Chạy ngoài app desktop thì không có thư mục
// này nên không hiện.
import { useMutation } from '@tanstack/react-query';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { shellBridge, viaShell } from '../../engine/shell-bridge.ts';
import { toApiError } from '../../engine/transport.ts';

export function LicensesSection() {
  const { t } = useTranslation('f12');
  const id = useId();
  const open = useMutation({ mutationFn: () => viaShell((s) => s.openLicenses()) });
  if (!shellBridge()) return null;
  return (
    <section className="st-group" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>{t('settings.licenses.title')}</h3>
      <div className="st-choice">
        <p id={`${id}-hint`} className="st-hint">
          {t('settings.licenses.hint')}
        </p>
        <button type="button" className="sh-btn" aria-describedby={`${id}-hint`} disabled={open.isPending} onClick={() => open.mutate()}>
          {t('settings.licenses.open')}
        </button>
      </div>
      {open.isError && (
        <p className="st-error" role="alert">
          {t('settings.licenses.error', { code: toApiError(open.error).code })}
        </p>
      )}
    </section>
  );
}
