// Khung chat (F04 §5, T-04-20): dùng khung F03 không có dải bước — header, dòng trạng thái `○ rảnh` /
// `▶ đang trả lời` + "Dừng lượt" (F04 R5), transcript (component T-03-02), hỏi tăng / kết thúc budget (R9), nút
// "Tiếp tục chat" khi dừng vì lỗi khác (R9b), ô nhập.
import { type ApiError, type Id, type SessionDetail } from '@aidev/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { STATE_SYMBOL, displayState } from '../common/status.ts';
import { DraftActionsContext, type DraftActions, type OpenedDrafts } from '../../board/drafts/draft-actions.ts';
import { CreateDraftsView } from '../../board/drafts/CreateDraftsView.tsx';
import { useDraftMessage, type DraftComposer } from '../../board/drafts/useDraftMessage.ts';
import { DraftBlockRow } from '../../board/drafts/DraftBlockRow.tsx';
import { SessionHeader } from '../header/SessionHeader.tsx';
import { useSessionDetail } from '../header/useSessionDetail.ts';
import { CardsRowContext } from '../transcript/cards-row.ts';
import { ConversationTab } from '../transcript/ConversationTab.tsx';
import type { CardsRow } from '../transcript/model.ts';
import { AgentPicker } from './AgentPicker.tsx';
import { needsBudgetAnswer } from './budget.ts';
import { BudgetPrompt } from './BudgetPrompt.tsx';
import { Composer } from './Composer.tsx';
import { needsResume, ResumePrompt } from './ResumePrompt.tsx';
import { useOutgoing } from './useOutgoing.ts';
import { useAgentSwitch } from './useAgentSwitch.ts';
import { RunWorkflowButton } from './RunWorkflowButton.tsx';
import './chat.css';

/** Chat đang rảnh nhận tin mới (F04 R2). */
export function chatCanSend(s: Pick<SessionDetail, 'state' | 'waitingFor'>): boolean {
  return s.state === 'waiting' && s.waitingFor === 'input';
}

function TurnStatus({ session, sending }: { session: SessionDetail; sending: boolean }) {
  const { t } = useTranslation('f04');
  const engine = useEngine();
  const [aborting, setAborting] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const ds = displayState({ ...session, workflowId: session.workflow.id });
  const answering = session.state === 'running';

  const cancelTurn = async () => {
    setAborting(true);
    setError(null);
    try {
      await engine.call('session.cancelTurn', { sessionId: session.id });
    } catch (err) {
      setError(toApiError(err));
    } finally {
      setAborting(false);
    }
  };

  if (!answering && (ds !== 'idle' || sending)) return null;
  return (
    <div className="ch-status" role="status">
      <span className={`state-${ds}`}>
        <span className="state-symbol" aria-hidden="true">
          {STATE_SYMBOL[ds]}
        </span>{' '}
        {answering ? t('status.answering') : t('status.idle')}
      </span>
      {answering && (
        <button type="button" className="sh-btn" disabled={aborting} onClick={() => void cancelTurn()}>
          {t('stopTurn')}
        </button>
      )}
      {error && <span className="ch-error">{t('composer.failed', { code: error.code })}</span>}
    </div>
  );
}

/** Chat có project: thêm nút "Soạn thẻ" và khối thẻ trong hội thoại (R11). */
function ProjectChat({ session, projectId }: { session: SessionDetail; projectId: Id }) {
  return <ChatBody session={session} draft={useDraftMessage(projectId)} />;
}

export function ChatView({ session }: { session: SessionDetail }) {
  return session.projectId === null ? <ChatBody session={session} /> : <ProjectChat session={session} projectId={session.projectId} />;
}

const draftBlock = ({ stepRunId, turn, read, latest }: CardsRow) => <DraftBlockRow stepRunId={stepRunId} turn={turn} read={read} latest={latest} />;

function ChatBody({ session, draft }: { session: SessionDetail; draft?: DraftComposer }) {
  const agentSwitch = useAgentSwitch(session.id);
  const { outgoing, send } = useOutgoing(session.id, agentSwitch.settled);
  const canSend = chatCanSend(session);
  const [opened, setOpened] = useState<OpenedDrafts | null>(null);
  const answering = session.state === 'running' || session.state === 'queued';
  const actions: DraftActions | null = draft ? { sessionId: session.id, canSend, ask: (text) => send(() => draft.build(text)), open: setOpened, answering } : null;
  return (
    <div className="ch">
      <SessionHeader session={session} extra={<RunWorkflowButton session={session} />} />
      {opened && session.projectId !== null && <CreateDraftsView projectId={session.projectId} drafts={opened} onClose={() => setOpened(null)} />}
      {/* Ẩn chứ không gỡ: chữ đang gõ và chỗ đang đọc còn nguyên khi quay lại. */}
      <div className="ch-main" hidden={opened !== null}>
        <TurnStatus session={session} sending={outgoing?.sending === true} />
        <div className="ch-transcript">
          <DraftActionsContext value={actions}>
            <CardsRowContext value={actions && draftBlock}>
              <ConversationTab sessionId={session.id} session={session} outgoing={outgoing} />
            </CardsRowContext>
          </DraftActionsContext>
        </div>
        {needsBudgetAnswer(session) && <BudgetPrompt session={session} />}
        {needsResume(session) && <ResumePrompt session={session} ready={agentSwitch.settled} />}
        <Composer send={send} canSend={canSend} projectId={session.projectId} {...(draft ? { draft } : {})} agent={<AgentPicker session={session} agentSwitch={agentSwitch} />} />
      </div>
    </div>
  );
}

/** Khung chat nối engine: `session.get` + realtime `session:<id>`. */
export function ChatPane({ sessionId }: { sessionId: Id }) {
  const { t } = useTranslation('f04');
  const q = useSessionDetail(sessionId);
  if (q.data && q.data.id === sessionId) return <ChatView session={q.data} />;
  if (q.error) return <p role="alert">{t('loadFailed', { code: toApiError(q.error).code })}</p>;
  return <p role="status">{t('common:status.loading')}</p>;
}
