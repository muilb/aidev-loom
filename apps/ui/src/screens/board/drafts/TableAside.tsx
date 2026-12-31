// Các hàng không thành thẻ, kèm số dòng và lý do (F17 R48, AC-17-59). Hàng tiêu đề nhóm thì người dùng lấy lại được.
import { useTranslation } from 'react-i18next';
import { redactSecrets } from '@aidev/contracts';
import { HiddenText } from '../../../components/HiddenText.tsx';
import type { Matched } from './table-model.ts';

/** File chữ dài có thể có hàng nghìn dòng ngoài bảng; phần còn lại vẫn nói rõ số lượng. */
export const ASIDE_SHOWN = 100;

export function TableAside({ rows, onKeep }: { rows: Matched['aside']; onKeep(at: number, on: boolean): void }) {
  const { t } = useTranslation('f17');
  if (rows.length === 0) return null;
  return (
    <section aria-label={t('table.aside')}>
      <h3>{t('table.aside')}</h3>
      <ul className="dr-plain">
        {rows.slice(0, ASIDE_SHOWN).map((r) => (
          <li key={`${r.at} ${r.reason}`}>
            {t('table.asideRow', { at: r.at, reason: t(`table.skip.${r.reason}`) })} <HiddenText text={redactSecrets(r.text).slice(0, 300)} />
            {r.canKeep && (
              <label className="dr-keep">
                <input type="checkbox" checked={r.kept} onChange={(e) => onKeep(r.at, e.target.checked)} /> {t('table.keep', { at: r.at })}
              </label>
            )}
          </li>
        ))}
      </ul>
      {rows.length > ASIDE_SHOWN && <p>{t('table.asideMore', { count: rows.length - ASIDE_SHOWN })}</p>}
    </section>
  );
}
