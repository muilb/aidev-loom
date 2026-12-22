// Tab Sự kiện của màn session (F03 R7, T-03-20): bảng event miền (`session.events`) — thời điểm, loại, actor, tóm tắt
// payload (bung ra JSON đầy đủ); cũ trước, "Tải thêm" lấy trang sau, event mới nối vào cuối theo thời gian thực.
// Hàng `approval_decided` bung ra thì hiện lại thẻ duyệt đã quyết định (F09 R8) phía trên JSON; thẻ chỉ đọc khi bung,
// để trang 200 event không kéo theo một loạt `approval.get` / `session.diff`. Hàng `decision_made` / `decision_escalated`
// cũng vậy: bung ra thì hiện thẻ quyết định đọc từ bản ghi (F03 R11).
import type { DomainEventView } from '@aidev/contracts';
import type { UseInfiniteQueryResult } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { OpenTarget } from '../../../components/approval/blocks.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { intlLocale, isLanguage } from '../../../i18n/i18n.ts';
import { EventDecision } from '../decisions/DecisionPanels.tsx';
import { decisionRef } from '../decisions/model.ts';
import { DecidedApproval } from './DecidedApproval.tsx';
import { actorLabel, decidedApprovalId, payloadJson, payloadSummary } from './model.ts';
import './events.css';

type EventsQuery = UseInfiniteQueryResult<readonly DomainEventView[]>;

function Actor({ e }: { e: DomainEventView }) {
  const { t } = useTranslation('f03');
  const a = actorLabel(e.actor);
  return a.kind === 'agent' ? <code>{e.actor}</code> : <>{t(`events.actorKind.${a.kind}`)}</>;
}

function EventRow({ e, fmt, onOpen }: { e: DomainEventView; fmt: Intl.DateTimeFormat; onOpen: OpenTarget | undefined }) {
  const summary = payloadSummary(e.payload);
  const approvalId = decidedApprovalId(e);
  const decision = decisionRef(e);
  const [open, setOpen] = useState(false);
  return (
    <tr className={`ev-row ev-${e.type}`}>
      <td className="ev-time">
        <time dateTime={new Date(e.ts).toISOString()}>{fmt.format(e.ts)}</time>
      </td>
      <td>
        <code>{e.type}</code>
      </td>
      <td>
        <Actor e={e} />
      </td>
      <td className="ev-summary">
        {summary === '' ? (
          '—'
        ) : (
          <details onToggle={(ev) => setOpen(ev.currentTarget.open)}>
            <summary>{summary}</summary>
            {approvalId !== null && open && <DecidedApproval approvalId={approvalId} onOpen={onOpen} />}
            {decision !== null && open && <EventDecision decision={decision} />}
            <pre>{payloadJson(e.payload)}</pre>
          </details>
        )}
      </td>
    </tr>
  );
}

export interface EventsTabProps {
  q: EventsQuery;
  /** "Xem plan / diff / kiểm tra" trên thẻ đã quyết định → tab tương ứng. */
  onOpen?: OpenTarget | undefined;
}

export function EventsTab({ q, onOpen }: EventsTabProps) {
  const { t, i18n } = useTranslation('f03');
  const lng = isLanguage(i18n.language) ? i18n.language : 'vi';
  const fmt = new Intl.DateTimeFormat(intlLocale(lng), { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const error = q.error ? <p className="ev-error" role="alert">{t('events.loadFailed', { code: toApiError(q.error).code })}</p> : null;
  if (!q.data) return error ?? <p role="status">{t('common:status.loading')}</p>;
  if (q.data.length === 0) return error ?? <p className="ev-note">{t('events.empty')}</p>;
  // Lỗi khi đã có bảng: giữ bảng. Lỗi của "Tải thêm" hiện cạnh nút (cuối bảng), lỗi làm mới hiện phía trên.
  const moreFailed = q.isFetchNextPageError;
  return (
    <div className="ev">
      {!moreFailed && error}
      <table className="ev-table">
        <caption className="visually-hidden">{t('events.table')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('events.time')}</th>
            <th scope="col">{t('events.type')}</th>
            <th scope="col">{t('events.actor')}</th>
            <th scope="col">{t('events.summary')}</th>
          </tr>
        </thead>
        <tbody>
          {q.data.map((e) => (
            <EventRow key={e.id} e={e} fmt={fmt} onOpen={onOpen} />
          ))}
        </tbody>
      </table>
      {moreFailed && error}
      {q.hasNextPage && (
        <button type="button" className="ev-more" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
          {t('events.loadMore')}
        </button>
      )}
    </div>
  );
}
