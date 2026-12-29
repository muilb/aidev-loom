// Header màn session (F03 R1, R1b, R1d, R8, R11): tiêu đề sửa được, workflow + nguồn, project, mức cô lập, yêu cầu, chip
// trạng thái (+ lý do chờ khi `queued`), đồng hồ, budget đã dùng, nút điều khiển hợp lệ theo trạng thái (AC-03-06), mở
// trong cửa sổ mới. Chat (F04 §5) dùng chung khung này nhưng chỉ có tiêu đề, workflow, project, chip và đồng hồ.
import { CHAT_WORKFLOW_ID, TERMINAL_STATES, type SessionDetail } from '@aidev/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { UnscopedBadge } from '../../../components/UnscopedBadge.tsx';
import { STATE_LABEL, STATE_SYMBOL, displayState, queueReasonText, useClockText } from '../common/status.ts';
import { formatElapsed, useNow } from '../common/useNow.ts';
import { ResumeFromButton } from './ResumeDialog.tsx';
import { GitLine } from './GitLine.tsx';
import { PauseButton, RerunButton, ResumeButton } from './RunButtons.tsx';
import { BudgetMeters, IsolationLabel, ProjectName, RequestLine } from './SessionFacts.tsx';
import { StopButton } from './StopButton.tsx';
import { TitleEditor } from './TitleEditor.tsx';
import { sessionKey } from './useSessionDetail.ts';
import '../common/controls.css';
import './header.css';

/** Nút điều khiển (F03 R1). `resumeFrom` = "Chạy tiếp…" của `failed` resumable (T-03-15). Chưa có: Fork (chờ chốt Q2-F03-1). */
export type HeaderAction = 'pause' | 'resume' | 'resumeFrom' | 'rerun' | 'stop';

/**
 * Nút hợp lệ theo trạng thái (AC-03-06): `running` → Tạm dừng, Huỷ; `queued` / `waiting` → Huỷ; `paused` → Tiếp tục,
 * Huỷ; `failed` resumable → Chạy tiếp…, Chạy lại; trạng thái cuối khác → Chạy lại. Chat dừng bằng
 * "Dừng lượt" ở khung chat (F04 R5), header chat chỉ có nút đó, không có Huỷ (F04 R5).
 */
export function headerActions(s: Pick<SessionDetail, 'state' | 'workflow' | 'resumable'>): HeaderAction[] {
  if (s.workflow.id === CHAT_WORKFLOW_ID) return [];
  if (s.state === 'failed' && s.resumable) return ['resumeFrom', 'rerun'];
  if (TERMINAL_STATES.includes(s.state)) return ['rerun'];
  if (s.state === 'running') return ['pause', 'stop'];
  return s.state === 'paused' ? ['resume', 'stop'] : ['stop'];
}

export function StateChip({ session }: { session: SessionDetail }) {
  const { t } = useTranslation('f03');
  const ds = displayState({ ...session, workflowId: session.workflow.id });
  const time = useClockText();
  // `queued` hoặc `running` đang chờ lượt agent (engine chỉ điền hai trường hợp này, 02 §11).
  const reason = session.queueReason ? queueReasonText(t, session.queueReason, time) : null;
  return (
    <span className={`sh-chip state-${ds}`}>
      <span aria-hidden="true" className="state-symbol">
        {STATE_SYMBOL[ds]}
      </span>{' '}
      {t(STATE_LABEL[ds])}
      {reason !== null && <span className="sh-chip-reason"> · {reason}</span>}
      {session.state === 'running' && session.pausePending === true && <span className="sh-chip-reason"> · {t('header.pausePending')}</span>}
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
  /** Mở session này trong cửa sổ mới (R1d). Vắng = không mở được (cửa sổ phụ, không có bridge) → không có nút. */
  onOpenInNewWindow?: ((sessionId: string) => void) | undefined;
  /** Đưa tới thẻ duyệt của `pendingApprovalId` (F03 R3). Vắng, hoặc engine không điền id → không có nút. */
  onOpenApproval?: (() => void) | undefined;
}

export function SessionHeader({ session, extra, onOpenInNewWindow, onOpenApproval }: SessionHeaderProps) {
  const { t } = useTranslation('f03');
  const qc = useQueryClient();
  // Command trả lời sau event mới hơn (vd. đã `paused` trước khi `session.pause` trả về) → giữ bản mới, không lùi lại.
  const onChanged = useCallback(
    (s: SessionDetail) => qc.setQueryData<SessionDetail>(sessionKey(s.id), (cur) => (cur && cur.updatedAt > s.updatedAt ? cur : s)),
    [qc],
  );
  const chat = session.workflow.id === CHAT_WORKFLOW_ID;
  const actions = headerActions(session);
  return (
    <header className="sh" aria-label={t('header.label')}>
      <div className="sh-line">
        <TitleEditor session={session} onSaved={onChanged} />
        <span className="sh-meta">
          {chat ? session.workflow.title : t('header.workflowSource', { title: session.workflow.title, source: t(`f02:source.${session.workflow.source}`) })}
        </span>
        {session.projectId !== null && <ProjectName projectId={session.projectId} />}
        {!chat && <IsolationLabel level={session.isolationLevel} />}
        {session.agent && session.agentUnscoped && <UnscopedBadge />}
        {extra}
        {!chat && onOpenInNewWindow && (
          <>
            <span className="sh-spacer" />
            <button type="button" className="sh-icon-btn" aria-label={t('header.openWindow')} title={t('header.openWindow')} onClick={() => onOpenInNewWindow(session.id)}>
              <span aria-hidden="true">⧉</span>
            </button>
          </>
        )}
      </div>
      {!chat && session.request !== null && session.request.trim() !== '' && <RequestLine request={session.request} />}
      {!chat && session.git && <GitLine session={session} git={session.git} />}
      <div className="sh-line">
        <StateChip session={session} />
        <Elapsed session={session} />
        {!chat && <BudgetMeters session={session} />}
        {onOpenApproval && session.state === 'waiting' && typeof session.pendingApprovalId === 'string' && (
          <button type="button" className="sh-btn" onClick={onOpenApproval}>
            {t('header.openApproval')}
          </button>
        )}
        {actions.length > 0 && (
          <div className="sh-actions">
            {actions.includes('pause') && <PauseButton session={session} onChanged={onChanged} />}
            {actions.includes('resume') && <ResumeButton session={session} onChanged={onChanged} />}
            {actions.includes('resumeFrom') && <ResumeFromButton session={session} onChanged={onChanged} />}
            {actions.includes('rerun') && <RerunButton session={session} />}
            {actions.includes('stop') && <StopButton session={session} onChanged={onChanged} />}
          </div>
        )}
      </div>
    </header>
  );
}
