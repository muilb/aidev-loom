// Kết quả của lần đưa đi (F17 R40, R41; T-17-80): bao nhiêu thẻ đã đi, thẻ nào trạm chưa nhận và vì sao, đang chờ ai.
import type { BoardSnapshot, SprintPlan } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../../sessions/common/visibleText.ts';
import type { CardLocal } from '../card-model.ts';
import { sentCount, waitingFor, type PlanSend, type Waiting } from './plan-send-model.ts';
import { useSendReason } from './useSendReason.ts';

export interface SendResultProps {
  send: PlanSend;
  plan: SprintPlan;
  board: BoardSnapshot;
  local: readonly CardLocal[];
  codeOf(cardId: string): string;
}

export function SendResult({ send, plan, board, local, codeOf }: SendResultProps) {
  const { t, i18n } = useTranslation('f17');
  const reasonText = useSendReason();
  const planned = new Set(plan.items.map((i) => i.cardId));
  // Người lập đã bỏ thẻ ra thì không còn gì để nhắc.
  const refused = send.items.filter((i) => i.step === 'refused' && planned.has(i.cardId));
  const titles = new Map(board.cards.map(({ card }) => [card.id, card.title]));
  const names = new Map(board.members.map((m) => [m.id, m.name]));
  const waiting = waitingFor(send, board, local);
  const list = new Intl.ListFormat(i18n.language, { type: 'conjunction' });
  const people = (key: 'accept' | 'start') =>
    list.format(waiting.filter((w: Waiting) => w[key] > 0).map((w) => t('send.person', { name: visibleName(names.get(w.memberId ?? '') ?? t('log.formerMember')), count: w[key] })));
  return (
    <div className="bd-plan-result">
      {send.state === 'finished' && <strong>{t('send.finished', sentCount(send))}</strong>}
      {refused.length > 0 && (
        <div>
          <p className="sh-warn-line">{t('send.refused')}</p>
          <ul>
            {refused.map((i) => (
              <li key={i.cardId}>
                {codeOf(i.cardId)} <bdi>{visibleName(titles.get(i.cardId) ?? '')}</bdi>: {reasonText(i.reason ?? 'other')}
              </li>
            ))}
          </ul>
        </div>
      )}
      {waiting.some((w) => w.accept > 0) && <p>{t('send.waitAccept', { people: people('accept') })}</p>}
      {waiting.some((w) => w.start > 0) && <p>{t('send.waitStart', { people: people('start') })}</p>}
      {waiting.length > 0 && <p className="sh-hint">{t('send.notRunning')}</p>}
    </div>
  );
}
