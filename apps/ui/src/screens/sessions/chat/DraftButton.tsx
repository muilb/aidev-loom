// Nút "Soạn thẻ" (F04 R11, F17 R43) và "Soạn workflow" (F04 R12) cạnh "Gửi", kèm số ký tự còn gõ được.
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { intlLocale, isLanguage } from '../../../i18n/i18n.ts';

interface DraftButtonProps {
  /** Nhóm chữ của nút trong f04. */
  kind: 'draft' | 'workflowDraft';
  /** Số ký tự còn lại, âm = quá trần; `null` = ô nhập trống, vẫn soạn được từ những gì vừa nói. */
  left: number | null;
  /** Còn ít hơn mức này mới hiện con số. */
  showFrom?: number;
  idle: boolean;
  onClick(): void;
}

export function DraftButton({ kind, left, showFrom = Infinity, idle, onClick }: DraftButtonProps) {
  const { t, i18n } = useTranslation('f04');
  const id = useId();
  const shown = left !== null && left < showFrom;
  const over = left !== null && left < 0;
  const n = new Intl.NumberFormat(intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi')).format(Math.abs(left ?? 0));
  return (
    <>
      {shown && (
        <span id={id} className={over ? 'ch-left ch-left-over' : 'ch-left'}>
          {over ? t(`${kind}.over`, { n }) : t(`${kind}.left`, { n })}
        </span>
      )}
      <button type="button" className="ch-draft" title={t(`${kind}.hint`)} aria-describedby={shown ? id : undefined} disabled={!idle || over} onClick={onClick}>
        {t(`${kind}.button`)}
      </button>
    </>
  );
}
