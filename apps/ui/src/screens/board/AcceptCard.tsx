// Một thẻ ở màn nhận việc (F17 R10, R10b, R23b; T-17-28): trọn chữ sẽ đưa cho agent, workflow, cỡ, ô chọn riêng.
import { readyGaps, type Card } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { Body, HiddenText } from '../../components/HiddenText.tsx';
import type { AcceptRow } from './accept-model.ts';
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
  return (
    <li className="sh-card bd-accept">
      <label>
        <input type="checkbox" checked={checked} disabled={disabled || sent === null} onChange={(e) => onCheck(e.target.checked)} />{' '}
        <strong>
          {code} <HiddenText text={card.title} />
        </strong>
      </label>
      <div className="sh-hint">
        {t('field.size')}: {card.size ?? t('detail.none')} · {t('field.workflow')}: <code>{card.workflow}</code>
        {workflow && ` (${t(`accept.source.${workflow.source}`)})`}
      </div>
      {changed && <p className="sh-warn-line" role="note">{t('accept.changed')}</p>}
      {blocked !== null && <p className="sh-warn-line" role="note">{blocked === 'not_ready' ? gapsText(code, readyGaps(card, hasOpenSprint)) : t(`accept.blocked.${blocked}`)}</p>}
      {item.fromBase && <p className="sh-warn-line" role="note">{t('accept.fromBase')}</p>}
      <Body text={item.agentRequest} />
    </li>
  );
}
