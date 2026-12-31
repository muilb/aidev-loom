// Danh sách màn Audit (F13 R5, §5): mỗi dòng một event — giờ, actor, loại, session `#seq` + tiêu đề, lý do của
// `policy_override` (AC-13-04), tóm tắt payload bung ra JSON. Mới trước; "Tải thêm" lấy trang cũ hơn.
// Bấm loại event → mở session tại event đó (T-13-18). Dòng `decision_*` bung ra có thẻ quyết định kèm "Xem state đã gửi" (R8).
// Phần đổi theo lần chạy (giờ trong `<time>`, payload có đường dẫn / sha) đánh `data-volatile` để E2E che khi so ảnh.
import type { AuditEventView } from '@aidev/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TimeText } from '../../components/TimeText.tsx';
import { toApiError } from '../../engine/transport.ts';
import { intlLocale, isLanguage } from '../../i18n/i18n.ts';
import { EventDecision } from '../sessions/decisions/DecisionPanels.tsx';
import { decisionRef } from '../sessions/decisions/model.ts';
import { actorLabel, payloadJson, payloadSummary } from '../sessions/events/model.ts';
import { visibleName } from '../sessions/common/visibleText.ts';
import { overrideReason } from './filter.ts';
import { sessionRef, type SessionRef } from './model.ts';
import type { useAuditList } from './useAuditList.ts';

/**
 * Tóm tắt đủ ngắn để nằm một dòng trong cột Chi tiết (audit.css): đường dẫn / sha dài ngắn khác nhau không làm dòng cao
 * thấp khác nhau. Rút gọn bằng chữ, không bằng `text-overflow`: AC-16-10 coi chữ bị khung cắt là lỗi. Bấm mở → JSON đủ.
 */
const SUMMARY_MAX = 40;

type AuditQuery = ReturnType<typeof useAuditList>;

interface RowActions {
  /** "Chỉ session này". */
  onSession(session: SessionRef): void;
  /** Mở session tại event. */
  onOpen(session: SessionRef, eventId: number): void;
}

function Actor({ e }: { e: AuditEventView }) {
  const { t } = useTranslation('f13');
  const a = actorLabel(e.actor);
  return a.kind === 'agent' ? <code>{e.actor}</code> : <>{t(`actor.${a.kind}`)}</>;
}

function Details({ e }: { e: AuditEventView }) {
  const { t } = useTranslation('f13');
  const reason = overrideReason(e.type, e.payload);
  const summary = payloadSummary(e.payload, SUMMARY_MAX);
  const decision = decisionRef(e);
  // JSON chỉ dựng khi mở: `<pre>` trong `<details>` đóng vẫn có khung layout (Chromium) và lấn ra ngoài cửa sổ (AC-16-10).
  const [open, setOpen] = useState(false);
  return (
    <>
      {reason !== null && (
        <p className="au-reason">
          {t('row.reason')} <q>{visibleName(reason)}</q>
        </p>
      )}
      {summary === '' ? (
        reason === null && '—'
      ) : (
        <details data-volatile onToggle={(ev) => setOpen(ev.currentTarget.open)}>
          <summary>{summary}</summary>
          {open && decision !== null && <EventDecision decision={decision} />}
          {open && <pre>{payloadJson(e.payload)}</pre>}
        </details>
      )}
    </>
  );
}

function EventType({ e, session, onOpen }: { e: AuditEventView; session: SessionRef | null; onOpen: RowActions['onOpen'] }) {
  const { t } = useTranslation('f13');
  const type = <code>{e.type}</code>;
  if (session === null) return type;
  return (
    <button type="button" className="au-open" aria-label={t('row.open', { type: e.type, seq: session.seq })} onClick={() => onOpen(session, e.id)}>
      {type}
    </button>
  );
}

function Row({ e, fmt, onSession, onOpen }: { e: AuditEventView; fmt: Intl.DateTimeFormat } & RowActions) {
  const { t } = useTranslation('f13');
  const s = sessionRef(e);
  return (
    <tr className={`au-row au-${e.type}`}>
      <td className="au-time">
        <TimeText at={e.ts} format={fmt} />
      </td>
      <td>
        <Actor e={e} />
      </td>
      <td>
        <EventType e={e} session={s} onOpen={onOpen} />
      </td>
      <td className="au-session">
        {s ? (
          <>
            #{s.seq} <bdi>{visibleName(s.title)}</bdi>{' '}
            <button type="button" className="sh-btn au-only" aria-label={t('row.onlySession', { seq: s.seq })} onClick={() => onSession(s)}>
              {t('row.only')}
            </button>
          </>
        ) : (
          '—'
        )}
      </td>
      <td className="au-details">
        <Details e={e} />
      </td>
    </tr>
  );
}

export function AuditList({ q, ...actions }: { q: AuditQuery } & RowActions) {
  const { t, i18n } = useTranslation('f13');
  const lng = isLanguage(i18n.language) ? i18n.language : 'vi';
  const fmt = new Intl.DateTimeFormat(intlLocale(lng), { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const error = q.error ? (
    <p className="au-error" role="alert">
      {t('list.loadFailed', { code: toApiError(q.error).code })}{' '}
      <button type="button" className="sh-btn" onClick={() => void q.refetch()}>
        {t('list.retry')}
      </button>
    </p>
  ) : null;
  if (!q.data) return error ?? <p role="status">{t('common:status.loading')}</p>;
  if (q.data.length === 0) return error ?? <p role="status" className="au-note">{t('list.empty')}</p>;
  // Lỗi khi đã có bảng: giữ bảng; lỗi của "Tải thêm" hiện cạnh nút ở cuối.
  const moreFailed = q.isFetchNextPageError;
  return (
    <>
      {!moreFailed && error}
      <table className="au-table au-events">
        <caption className="visually-hidden">{t('list.table')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('list.time')}</th>
            <th scope="col">{t('list.actor')}</th>
            <th scope="col">{t('list.type')}</th>
            <th scope="col">{t('list.session')}</th>
            <th scope="col">{t('list.details')}</th>
          </tr>
        </thead>
        <tbody>
          {q.data.map((e) => (
            <Row key={e.id} e={e} fmt={fmt} {...actions} />
          ))}
        </tbody>
      </table>
      {moreFailed && error}
      {q.hasNextPage && (
        <button type="button" className="sh-btn au-more" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
          {t('list.loadMore')}
        </button>
      )}
    </>
  );
}
