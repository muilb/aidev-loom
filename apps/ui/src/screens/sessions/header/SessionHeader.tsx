// Header màn session — Phase 1 (F03 R1, R1b, R8): tiêu đề sửa được, workflow, chip trạng thái (+ lý do chờ khi
// `queued`), đồng hồ thời gian chạy, nút điều khiển hợp lệ theo trạng thái (AC-03-06).
import { CHAT_WORKFLOW_ID, TERMINAL_STATES, type SessionDetail } from '@aidev/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { intlLocale, isLanguage } from '../../../i18n/i18n.ts';
import { STATE_LABEL, STATE_SYMBOL, displayState, queueReasonText } from '../common/status.ts';
import { formatElapsed, useNow } from '../common/useNow.ts';
import { StopButton } from './StopButton.tsx';
import { TitleEditor } from './TitleEditor.tsx';
import { sessionKey } from './useSessionDetail.ts';
import '../common/controls.css';
import './header.css';

/** Nút điều khiển Phase 1 (F03 R1). Tạm dừng / Chạy tiếp / Chạy lại / Fork có từ Phase 2 (chưa có command). */
export type HeaderAction = 'stop';

/**
 * Nút hợp lệ theo trạng thái (AC-03-06): `queued` / `running` / `waiting` / `paused` → Huỷ. Chat dừng bằng
 * "Dừng lượt" ở khung chat (F04 R5), header chat chỉ có nút đó, không có Huỷ (F04 R5).
 */
export function headerActions(s: Pick<SessionDetail, 'state' | 'workflow'>): HeaderAction[] {
  if (s.workflow.id === CHAT_WORKFLOW_ID) return [];
  return TERMINAL_STATES.includes(s.state) ? [] : ['stop'];
}

export function StateChip({ session }: { session: SessionDetail }) {
  const { t, i18n } = useTranslation('f03');
  const ds = displayState({ ...session, workflowId: session.workflow.id });
  const lng = isLanguage(i18n.language) ? i18n.language : 'vi';
  const time = (ts: number) => new Date(ts).toLocaleTimeString(intlLocale(lng), { hour: '2-digit', minute: '2-digit' });
  // `queued` hoặc `running` đang chờ lượt agent (engine chỉ điền hai trường hợp này, 02 §11).
  const reason = session.queueReason ? queueReasonText(t, session.queueReason, time) : null;
  return (
    <span className={`sh-chip state-${ds}`}>
      <span aria-hidden="true" className="state-symbol">
        {STATE_SYMBOL[ds]}
      </span>{' '}
      {t(STATE_LABEL[ds])}
      {reason !== null && <span className="sh-chip-reason"> · {reason}</span>}
      {session.state === 'failed' && session.stateReason && (
        <span className="sh-chip-reason"> · {t(`f03:failReason.${session.stateReason}`)}</span>
      )}
    </span>
  );
}

function Elapsed({ session }: { session: SessionDetail }) {
  const { t } = useTranslation('f03');
  const now = useNow(session.endedAt === null);
  const ms = (session.endedAt ?? now) - session.createdAt;
  return (
    <span className="sh-elapsed">
      <span className="visually-hidden">{t('header.elapsed')} </span>
      <time dateTime={`PT${Math.max(0, Math.floor(ms / 1000))}S`}>{formatElapsed(ms)}</time>
    </span>
  );
}

export interface SessionHeaderProps {
  session: SessionDetail;
  /** Phần thêm bên phải dòng tiêu đề (chọn provider/model, "Chạy workflow…" của chat — F04). */
  extra?: ReactNode;
}

export function SessionHeader({ session, extra }: SessionHeaderProps) {
  const { t } = useTranslation('f03');
  const qc = useQueryClient();
  const onChanged = useCallback((s: SessionDetail) => qc.setQueryData(sessionKey(s.id), s), [qc]);
  const actions = headerActions(session);
  return (
    <header className="sh" aria-label={t('header.label')}>
      <div className="sh-line">
        <TitleEditor session={session} onSaved={onChanged} />
        <span className="sh-meta">{session.workflow.title}</span>
        {extra}
      </div>
      <div className="sh-line">
        <StateChip session={session} />
        <Elapsed session={session} />
        <span className="sh-spacer" />
        {actions.includes('stop') && <StopButton session={session} onChanged={onChanged} />}
      </div>
    </header>
  );
}
