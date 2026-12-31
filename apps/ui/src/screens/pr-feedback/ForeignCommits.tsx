// Commit trên PR không do app đẩy (F10 R8b, AC-10-44): ai viết, đổi file nào. File cần xem kỹ đứng trước, luôn hiện đủ.
import type { PrForeignCommits } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { HiddenText } from '../../components/HiddenText.tsx';

/** `runs`: lần sửa có gồm code này không; commit chạm `.aidev/` thì PR mới tách từ trước chúng (R8b). */
export function ForeignCommits({ foreign: { count, authors, files, moreFiles }, runs }: { foreign: PrForeignCommits; runs: boolean }) {
  const { t } = useTranslation('f10');
  return (
    <section className="sh-card" aria-label={t('foreign.title', { count })}>
      <strong>{t('foreign.title', { count })}</strong>
      <div className="sh-line">
        {t('foreign.authors')}
        {authors.map((a) => <span key={`${a.name} ${a.bot}`}><HiddenText text={a.name} />{a.bot && <> <span className="sh-badge">{t('tag.bot')}</span></>}</span>)}
      </div>
      {runs && <p className="sh-warn-line">{t('foreign.runs')}</p>}
      <ul className="pf-files" tabIndex={0} aria-label={t('foreign.files')}>
        {files.toSorted((a, b) => Number(b.flagged) - Number(a.flagged)).map((f) => (
          <li key={f.path}><code><HiddenText text={f.path} /></code>{f.flagged && <> <span className="sh-badge" data-tone="warn">{t('foreign.flagged')}</span></>}</li>
        ))}
      </ul>
      {moreFiles > 0 && <p className="sh-hint">{t('foreign.more', { count: moreFiles })}</p>}
    </section>
  );
}
