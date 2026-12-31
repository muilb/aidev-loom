// Nút "Soạn thẻ" cạnh "Gửi" và số ký tự còn gõ được (F04 R11, F17 R43).
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { intlLocale, isLanguage } from '../../../i18n/i18n.ts';

/** `left`: số ký tự còn lại, âm = quá trần; `null` = ô nhập trống, vẫn soạn được từ những gì vừa nói. */
export function DraftButton({ left, idle, onClick }: { left: number | null; idle: boolean; onClick(): void }) {
  const { t, i18n } = useTranslation('f04');
  const id = useId();
  const over = left !== null && left < 0;
  const n = new Intl.NumberFormat(intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi')).format(Math.abs(left ?? 0));
  return (
    <>
      {left !== null && (
        <span id={id} className={over ? 'ch-left ch-left-over' : 'ch-left'}>
          {over ? t('draft.over', { n }) : t('draft.left', { n })}
        </span>
      )}
      <button type="button" className="ch-draft" title={t('draft.hint')} aria-describedby={left === null ? undefined : id} disabled={!idle || over} onClick={onClick}>
        {t('draft.button')}
      </button>
    </>
  );
}
