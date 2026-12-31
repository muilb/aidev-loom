// Một thẻ ở màn nhận việc (F17 R10, R10b, R23b; T-17-28): trọn chữ sẽ đưa cho agent, workflow, cỡ, ô chọn riêng.
import { readyGaps, type Card } from '@aidev/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { hiddenCount } from '../../components/hidden-chars.ts';
import { Body, HiddenText } from '../../components/HiddenText.tsx';
import { shownWork, type AcceptRow } from './accept-model.ts';
import { useGapsText } from './useGapsText.ts';

export interface AcceptCardProps {
  row: AcceptRow;
  card: Card;
  code: string;
  hasOpenSprint: boolean;
  disabled: boolean;
  onCheck(checked: boolean): void;
}

export function AcceptCard({ row: { item, sent, changed, checked }, card, code, hasOpenSprint, disabled, onCheck }: AcceptCardProps) {
  const { t } = useTranslation('f17');
  const gapsText = useGapsText();
  const { blocked, workflow } = item;
  const work = shownWork(item, card);
  const id = useId();
  const hidden = hiddenCount(item.agentRequest) > 0;
  const notes = [changed && 'changed', blocked !== null && 'blocked', item.fromBase && 'base', hidden && 'hidden'].filter((n) => n !== false);
  return (
    <li className="sh-card bd-accept">
      <label>
        <input type="checkbox" checked={checked} disabled={disabled || sent === null} aria-describedby={notes.map((n) => `${id}-${n}`).join(' ') || undefined} onChange={(e) => onCheck(e.target.checked)} />{' '}
        <strong>
          {code} <HiddenText text={card.title} />
        </strong>
      </label>
      <div className="sh-hint">
        {t('field.size')}: {work.size ?? t('detail.none')} · {t('field.workflow')}: <code>{work.workflow}</code>
        {workflow && ` (${t(`accept.source.${workflow.source}`)})`}
      </div>
      {changed && <p id={`${id}-changed`} className="sh-warn-line" role="note">{t('accept.changed')}</p>}
      {blocked !== null && <p id={`${id}-blocked`} className="sh-warn-line" role="note">{blocked === 'not_ready' ? gapsText(code, readyGaps(card, hasOpenSprint)) : t(`accept.blocked.${blocked}`)}</p>}
      {item.fromBase && <p id={`${id}-base`} className="sh-warn-line" role="note">{t(`accept.fromBase.${item.fromBaseReason ?? 'no_session'}`)}</p>}
      <Body text={item.agentRequest} noteId={`${id}-hidden`} />
    </li>
  );
}
