// Lịch sử một thẻ (F17 R34; T-17-23): ai, máy nào, lúc nào, đổi gì. Mới nhất trước.
import { type ApiOutput, type BoardSnapshot, SUGGESTED_CRITERIA_FIELD } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import type { DateTimeText } from '../../i18n/day.ts';
import { visibleCode, visibleName } from '../sessions/common/visibleText.ts';

type Entry = NonNullable<ApiOutput<'board.card'>['log']>['history'][number];

/** Tên lệnh trạm ghi → khoá chữ. Trạm mới hơn app có thể ghi tên chưa có ở đây: khi đó hiện nguyên tên. */
const ACTIONS = {
  'card.create': 'create', 'card.update': 'update', 'card.move': 'move', 'card.order': 'order', 'card.comment': 'comment',
  'card.claim': 'claim', 'card.progress': 'progress', 'card.submit': 'submit', 'card.release': 'release', 'card.review': 'review',
  'card.lost': 'lost', 'card.found': 'found', 'sprint.close': 'sprintClose',
} as const;
const FIELDS = ['title', 'request', 'criteria', 'assigneeId', 'size', 'mode', 'workflow'] as const;
const isKnown = (action: string): action is keyof typeof ACTIONS => Object.hasOwn(ACTIONS, action);

export function HistoryList({ history, members, time }: { history: readonly Entry[]; members: BoardSnapshot['members']; time: DateTimeText }) {
  const { t } = useTranslation('f17');
  const what = (e: Entry) => {
    const action = isKnown(e.action) ? t(`history.${ACTIONS[e.action]}`) : e.action;
    const fields = e.action === 'card.update' ? FIELDS.filter((f) => e.fields.includes(f)).map((f) => t(`field.${f}`)) : [];
    return fields.length > 0 ? `${action}: ${fields.join(', ')}` : action;
  };
  return (
    <ol className="bd-log">
      {[...history].sort((a, b) => b.seq - a.seq).map((e) => {
        const member = members.find((m) => m.id === e.memberId);
        const device = member?.devices.find((d) => d.id === e.deviceId);
        return (
          <li key={e.seq}>
            <div className="sh-hint">
              <bdi>{visibleName(member?.name ?? t('log.formerMember'))}</bdi>
              {device && <bdi> ({visibleName(device.name)})</bdi>} · {time.format(e.at)}
            </div>
            <div>{what(e)}</div>
            {e.fields.includes(SUGGESTED_CRITERIA_FIELD) && <div>{t('history.aiCriteria', { name: visibleName(member?.name ?? t('log.formerMember')) })}</div>}
            {e.moved && <div>{t('history.moved', { from: t(`column.${e.moved.from}`), to: t(`column.${e.moved.to}`) })}</div>}
            {e.reason !== null && <p className="bd-text">{visibleCode(e.reason)}</p>}
          </li>
        );
      })}
    </ol>
  );
}
