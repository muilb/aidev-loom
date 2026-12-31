// Workflow có bước `check` sẽ chạy code của PR (F10 R20, AC-10-52): nêu rõ, cho xem file PR đổi, và phải được đồng ý.
import type { PrSource } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { HiddenText } from '../../../components/HiddenText.tsx';

export function CheckConsent({ source, allowed, onAllow }: { source: PrSource; allowed: boolean; onAllow(yes: boolean): void }) {
  const { t } = useTranslation('f10');
  const more = source.changedFiles - source.files.length;
  return (
    <section className="fp-consent" aria-label={t('start.checks.title')}>
      <p className="ns-warn">{t('start.checks.title')}</p>
      {source.files.length > 0 && (
        <ul className="fp-files" tabIndex={0} aria-label={t('foreign.files')}>
          {source.files.map((f) => <li key={f}><code><HiddenText text={f} /></code></li>)}
        </ul>
      )}
      {more > 0 && <p className="ns-hint">{t('foreign.more', { count: more })}</p>}
      <label><input type="checkbox" checked={allowed} onChange={(e) => onAllow(e.target.checked)} /> {t('start.checks.allow')}</label>
    </section>
  );
}
