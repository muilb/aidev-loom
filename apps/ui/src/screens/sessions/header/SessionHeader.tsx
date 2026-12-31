// Header màn session (F03 R1, R1a, R1b, R1d, R8, R11): dòng 1 tiêu đề, chip trạng thái (+ lý do chờ khi `queued`), đồng hồ,
// nút hợp lệ theo trạng thái (AC-03-06), menu "⋯"; dòng 2 workflow, project, mức cô lập, branch, budget, "Chi tiết"; dòng 3
// chỉ khi base đã tiến (AC-03-28) hoặc PR có góp ý (R1e). Chat (F04 §5) dùng chung khung này nhưng chỉ có tiêu đề, workflow, project, chip và đồng hồ.
import { CHAT_WORKFLOW_ID, TERMINAL_STATES, type SessionDetail, type StepView } from '@aidev/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { UnscopedBadge } from '../../../components/UnscopedBadge.tsx';
import { FixSummary } from '../../pr-feedback/FixSummary.tsx';
import { PrFeedbackLine } from '../../pr-feedback/PrFeedbackLine.tsx';
import { STATE_LABEL, STATE_SYMBOL, displayState, queueReasonText, useClockText } from '../common/status.ts';
import { formatElapsed, useNow } from '../common/useNow.ts';
import { ResumeFromButton } from './ResumeDialog.tsx';
import { BaseAhead, GitBranch } from './GitLine.tsx';
import { HeaderMenu } from './HeaderMenu.tsx';
import { PauseButton, RerunButton, ResumeButton } from './RunButtons.tsx';
import { SessionDetails } from './SessionDetails.tsx';
import { BudgetMeters, IsolationLabel, ProjectName, WorkflowName } from './SessionFacts.tsx';
import { StopButton } from './StopButton.tsx';
import { TitleEditor } from './TitleEditor.tsx';
import { sessionKey } from './useSessionDetail.ts';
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
      {reason !== null && <span className="sh-chip-reason" title={reason}> · {reason}</span>}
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

function ControlButtons({ session, onChanged }: { session: SessionDetail; onChanged(s: SessionDetail): void }) {
  const actions = headerActions(session);
  return (
    <>
      {actions.includes('pause') && <PauseButton session={session} onChanged={onChanged} />}
      {actions.includes('resume') && <ResumeButton session={session} onChanged={onChanged} />}
      {actions.includes('resumeFrom') && <ResumeFromButton session={session} onChanged={onChanged} />}
      {actions.includes('rerun') && <RerunButton session={session} />}
      {actions.includes('stop') && <StopButton session={session} onChanged={onChanged} />}
    </>
  );
}

export interface SessionHeaderProps {
  session: SessionDetail;
  /** Bước của session cho "Chi tiết"; `null` = chưa biết. */
  steps?: readonly StepView[] | null;
  /** Phần thêm ở dòng hai ("Chạy workflow…" của chat — F04). */
  extra?: ReactNode;
  /** Mở session này trong cửa sổ mới (R1d). Vắng = không mở được (cửa sổ phụ, không có bridge) → menu không có mục này. */
  onOpenInNewWindow?: ((sessionId: string) => void) | undefined;
  /** Đưa tới thẻ duyệt của `pendingApprovalId` (F03 R3). Vắng, hoặc engine không điền id → không có nút. */
  onOpenApproval?: (() => void) | undefined;
}

export function SessionHeader({ session, steps = null, extra, onOpenInNewWindow, onOpenApproval }: SessionHeaderProps) {
  const { t } = useTranslation('f03');
  const qc = useQueryClient();
  // Command trả lời sau event mới hơn (vd. đã `paused` trước khi `session.pause` trả về) → giữ bản mới, không lùi lại.
  const onChanged = useCallback(
    (s: SessionDetail) => qc.setQueryData<SessionDetail>(sessionKey(s.id), (cur) => (cur && cur.updatedAt > s.updatedAt ? cur : s)),
    [qc],
  );
  const chat = session.workflow.id === CHAT_WORKFLOW_ID;
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const git = chat ? null : session.git;
  return (
    <header className="sh" aria-label={t('header.label')}>
      <div className="sh-line sh-row">
        <TitleEditor session={session} onSaved={onChanged} />
        <StateChip session={session} />
        <Elapsed session={session} />
        {!chat && (
          <div className="sh-actions">
            {onOpenApproval && session.state === 'waiting' && typeof session.pendingApprovalId === 'string' && (
              <button type="button" className="sh-btn" onClick={onOpenApproval}>
                {t('header.openApproval')}
              </button>
            )}
            <ControlButtons session={session} onChanged={onChanged} />
            <HeaderMenu session={session} onOpenInNewWindow={onOpenInNewWindow} />
          </div>
        )}
      </div>
      <div className={chat ? 'sh-line' : 'sh-line sh-row'}>
        <WorkflowName session={session} />
        {session.projectId !== null && <ProjectName projectId={session.projectId} />}
        {!chat && <IsolationLabel level={session.isolationLevel} />}
        {session.agent && session.agentUnscoped && <UnscopedBadge />}
        {git && <GitBranch branch={git.branch} />}
        {extra}
        {!chat && (
          <>
            <BudgetMeters session={session} />
            <button type="button" className="sh-btn sh-details-toggle" aria-expanded={open} aria-controls={open ? detailsId : undefined} onClick={() => setOpen((o) => !o)}>
              {t('header.details')}
            </button>
          </>
        )}
      </div>
      {git?.baseStatus && <BaseAhead status={git.baseStatus} />}
      {git?.prUrl && <PrFeedbackLine session={session} />}
      {git && <FixSummary session={session} />}
      {open && !chat && <SessionDetails id={detailsId} session={session} steps={steps} />}
    </header>
  );
}
