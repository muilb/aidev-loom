// Workflow có bước `check` sẽ chạy code của PR (F10 R20, AC-10-52): nêu rõ, cho xem file PR đổi, và phải được đồng ý.
import { isFlaggedFile, prFilesComplete, type PrSource } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { FlaggedFiles } from '../../../components/FlaggedFiles.tsx';

export function CheckConsent({ source, allowed, onAllow }: { source: PrSource; allowed: boolean; onAllow(yes: boolean): void }) {
  const { t } = useTranslation('f10');
  const complete = prFilesComplete(source);
  return (
    <section className="fp-consent" aria-label={t('start.checks.title')}>
      <p className="ns-warn">{t('start.checks.title')}</p>
      {source.files.length > 0 && (
        <FlaggedFiles files={source.files.map((path) => ({ path, flagged: isFlaggedFile(path) }))} />
      )}
      {!complete && <p className="ns-warn">{t('start.checks.more', { count: source.changedFiles, listed: source.files.length })}</p>}
      <label><input type="checkbox" checked={allowed} disabled={!complete} onChange={(e) => onAllow(e.target.checked)} /> {t('start.checks.allow')}</label>
    </section>
  );
}
