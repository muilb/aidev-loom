// Tab Sự kiện của màn session (F03 R7, T-03-20): bảng event miền (`session.events`) — thời điểm, loại, actor, tóm tắt
// payload (bung ra JSON đầy đủ); mới nhất trên cùng, "Tải thêm" lấy event cũ hơn, event mới chèn lên đầu theo thời gian thực.
// Thẻ duyệt đã quyết định (F09 R8) gom ở cuối tab (T-03-35); hàng `approval_decided` có nút "Xem thẻ" tới đó. Hàng
// `decision_made` / `decision_escalated` bung ra thì hiện thẻ quyết định đọc từ bản ghi (F03 R11). Mở từ màn Audit (F13 R5): tải tới event đó, bung hàng ra.
import type { DomainEventView } from '@aidev/contracts';
import type { UseInfiniteQueryResult } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CopyText } from '../../../components/CopyText.tsx';
import { TimeText } from '../../../components/TimeText.tsx';
import type { OpenTarget } from '../../../components/approval/blocks.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { intlLocale, isLanguage } from '../../../i18n/i18n.ts';
import { EventDecision } from '../decisions/DecisionPanels.tsx';
import { decisionRef } from '../decisions/model.ts';
import { DecidedCards, type ShowCard } from './DecidedCards.tsx';
import { actorLabel, decidedApprovalId, decidedCards, payloadJson, payloadSummary } from './model.ts';
import { useLoadUntilRevealed, useRevealRow, type EventReveal } from './reveal.ts';
import './events.css';

type EventsQuery = UseInfiniteQueryResult<readonly DomainEventView[]>;

function Actor({ e }: { e: DomainEventView }) {
  const { t } = useTranslation('f03');
  const a = actorLabel(e.actor);
  return a.kind === 'agent' ? <code>{e.actor}</code> : <>{t(`events.actorKind.${a.kind}`)}</>;
}

interface EventRowProps {
  e: DomainEventView;
  fmt: Intl.DateTimeFormat;
  /** "Xem thẻ" ở hàng `approval_decided`. */
  onShowCard: (card: ShowCard) => void;
  /** Hàng này là event cần tới; null với mọi hàng khác. */
  reveal: EventReveal | null;
}

function EventRow({ e, fmt, onShowCard, reveal }: EventRowProps) {
  const { t } = useTranslation('f03');
  const summary = payloadSummary(e.payload);
  const approvalId = decidedApprovalId(e);
  const decision = decisionRef(e);
  const [open, setOpen] = useState(false);
  const row = useRevealRow(reveal, () => setOpen(true));
  return (
    <tr ref={row} className={`ev-row ev-${e.type}`} data-event={e.id} {...(reveal !== null && { tabIndex: -1, 'aria-current': true })}>
      <td className="ev-time">
        <TimeText at={e.ts} format={fmt} />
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
          <details open={open} onToggle={(ev) => setOpen(ev.currentTarget.open)}>
            <summary>{summary}</summary>
            {decision !== null && open && <EventDecision decision={decision} />}
            {open && (
              <div className="ev-actions">
                {approvalId !== null && (
                  <button type="button" className="sh-btn" onClick={() => onShowCard({ approvalId })}>
                    {t('events.showCard')}
                  </button>
                )}
                <CopyText text={payloadJson(e.payload)} />
              </div>
            )}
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
  /** Event cần tới. */
  reveal?: EventReveal | null;
}

export function EventsTab({ q, onOpen, reveal = null }: EventsTabProps) {
  const { t, i18n } = useTranslation('f03');
  const [show, setShow] = useState<ShowCard>(null);
  useLoadUntilRevealed(q, reveal);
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
            <EventRow key={e.id} e={e} fmt={fmt} onShowCard={setShow} reveal={reveal?.eventId === e.id ? reveal : null} />
          ))}
        </tbody>
      </table>
      {moreFailed && error}
      {q.hasNextPage && (
        <button type="button" className="ev-more" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
          {t('events.loadMore')}
        </button>
      )}
      <DecidedCards cards={decidedCards(q.data)} fmt={fmt} show={show} onOpen={onOpen} />
    </div>
  );
}
