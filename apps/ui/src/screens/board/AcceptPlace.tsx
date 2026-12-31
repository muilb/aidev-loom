// Nơi sửa của một thẻ "Cần sửa" ở màn nhận việc (F17 R23, AC-17-42; T-10-45): sửa tiếp trong PR đang review hay mở PR mới, vì sao, và
// commit của người khác trên PR đó.
import type { ReworkPr } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { PrLink } from '../../components/PrLink.tsx';
import { ForeignCommits } from '../pr-feedback/ForeignCommits.tsx';
import '../pr-feedback/pr-feedback.css';

export interface AcceptPlaceProps {
  pr: ReworkPr;
  newPr: boolean;
  disabled: boolean;
  /** Gốc id; ô chọn thẻ đọc kèm `<id>-place`. */
  id: string;
  onNewPr(newPr: boolean): void;
}

/** Điều cần biết trước khi nhận; `null` = không có gì đặc biệt. */
export function placeNote({ newPrReason, block }: ReworkPr, newPr: boolean): 'willNew' | 'unreadable' | 'running' | null {
  if (newPrReason !== null) return 'willNew';
  if (block === 'pr_unreadable') return newPr ? null : 'unreadable';
  return block === 'fix_running' ? 'running' : null;
}

export function AcceptPlace({ pr, newPr, disabled, id, onNewPr }: AcceptPlaceProps) {
  const { t } = useTranslation('f17');
  const note = placeNote(pr, newPr);
  const locked = pr.newPrReason !== null;
  return (
    <>
      <div>
        <span id={`${id}-where`}>{t('f10:where.label')}</span> (<PrLink url={pr.prUrl} />)
      </div>
      <div className="sh-seg pf-where" role="radiogroup" aria-labelledby={`${id}-where`} aria-describedby={note ? `${id}-place` : undefined}>
        <label><input type="radio" name={id} checked={!newPr} disabled={disabled || locked} onChange={() => onNewPr(false)} />{t('f10:where.continue')}</label>
        <label><input type="radio" name={id} checked={newPr} disabled={disabled} onChange={() => onNewPr(true)} />{t('f10:where.newPr')}</label>
      </div>
      {note && <p id={`${id}-place`} className="sh-warn-line" role="note">{t(`accept.place.${note}`, { reason: pr.newPrReason ? t(`f10:reason.${pr.newPrReason}`) : '' })}</p>}
      {pr.foreign && <ForeignCommits foreign={pr.foreign} runs={pr.newPrReason !== 'pr_config_changed'} />}
    </>
  );
}
