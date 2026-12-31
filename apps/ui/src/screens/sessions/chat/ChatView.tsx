// Khung chat (F04 §5, T-04-20): dùng khung F03 không có dải bước — header, dòng trạng thái `○ rảnh` /
// `▶ đang trả lời` + "Dừng lượt" (F04 R5), transcript (component T-03-02), hỏi tăng / kết thúc budget (R9), nút
// "Tiếp tục chat" khi dừng vì lỗi khác (R9b), ô nhập.
import { type ApiError, type DraftSource, type Id, type SessionDetail } from '@aidev/contracts';
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { STATE_SYMBOL, displayState } from '../common/status.ts';
import { DraftActionsContext, type DraftActions, type OpenedDrafts } from '../../board/drafts/draft-actions.ts';
import { CreateDraftsView } from '../../board/drafts/CreateDraftsView.tsx';
import { useDraftMessage, type DraftComposer } from '../../board/drafts/useDraftMessage.ts';
import { draftReader } from '../../board/drafts/draft-reader.tsx';
import { suggestReader } from '../../board/suggest/suggest-reader.tsx';
import { workflowBlockReader } from '../../workflows/ai-draft/block-reader.tsx';
import { useWorkflowMessage, type WorkflowComposer } from '../../workflows/ai-draft/useWorkflowMessage.ts';
import { useWorkflowDraft } from '../../workflows/ai-draft/useWorkflowDraft.tsx';
import { WorkflowDraftContext } from '../../workflows/ai-draft/draft-context.ts';
import { KitAskButton } from '../../workflows/ai-kit/KitAskButton.tsx';
import { kitListReader } from '../../workflows/ai-kit/kit-reader.tsx';
import { SessionHeader } from '../header/SessionHeader.tsx';
import { useSessionDetail } from '../header/useSessionDetail.ts';
import { ConversationTab } from '../transcript/ConversationTab.tsx';
import { type ReplyReader, ReplyReadersContext } from '../transcript/reply-blocks.ts';
import { AgentPicker } from './AgentPicker.tsx';
import { needsBudgetAnswer } from './budget.ts';
import { BudgetPrompt } from './BudgetPrompt.tsx';
import { Composer } from './Composer.tsx';
import { needsResume, ResumePrompt } from './ResumePrompt.tsx';
import { useOutgoing } from './useOutgoing.ts';
import { useAgentSwitch } from './useAgentSwitch.ts';
import { useChatAttachments } from './useChatAttachments.ts';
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

/** Chat có project: thêm nút "Soạn thẻ" (R11), "Soạn workflow" (R12) và các khối app đọc được trong câu trả lời. Thêm loại khối mới thì thêm bộ đọc vào đây. */
function ProjectChat({ session, projectId }: { session: SessionDetail; projectId: Id }) {
  const readers = useMemo(() => [draftReader, suggestReader(projectId), workflowBlockReader, kitListReader], [projectId]);
  return <ChatBody session={session} draft={useDraftMessage(projectId)} workflow={useWorkflowMessage(projectId)} readers={readers} />;
}

export function ChatView({ session }: { session: SessionDetail }) {
  return session.projectId === null ? <ChatBody session={session} /> : <ProjectChat session={session} projectId={session.projectId} />;
}

const NO_READERS: readonly ReplyReader[] = [];

function ChatBody({ session, draft, workflow, readers = NO_READERS }: { session: SessionDetail; draft?: DraftComposer; workflow?: WorkflowComposer; readers?: readonly ReplyReader[] }) {
  const agentSwitch = useAgentSwitch(session.id);
  const { outgoing, send } = useOutgoing(session.id, agentSwitch.settled);
  const agent = agentSwitch.status.kind === 'switching' ? agentSwitch.status.to : session.agent;
  const files = useChatAttachments(session, agent);
  const { copy } = files.attachments;
  const canSend = chatCanSend(session);
  const [opened, setOpened] = useState<OpenedDrafts | null>(null);
  const returnTo = useRef<DraftSource | null>(null);
  const closeDrafts = () => {
    returnTo.current = opened?.source ?? null;
    setOpened(null);
  };
  const answering = session.state === 'running' || session.state === 'queued';
  const actions: DraftActions | null = draft ? { sessionId: session.id, canSend, ask: (text) => send(() => draft.build(text)), open: setOpened, returnTo, answering } : null;
  const flow = useWorkflowDraft(session, workflow, { canSend, answering, send });
  return (
    <div className="ch">
      <SessionHeader session={session} extra={<RunWorkflowButton session={session}>{flow?.actions.kit && <KitAskButton chat={flow.actions.kit} agent={agent} />}</RunWorkflowButton>} />
      {opened && session.projectId !== null && <CreateDraftsView projectId={session.projectId} drafts={opened} onClose={closeDrafts} />}
      {flow?.view}
      {/* Ẩn chứ không gỡ: chữ đang gõ và chỗ đang đọc còn nguyên khi quay lại. */}
      <div className="ch-main" hidden={opened !== null || Boolean(flow?.view)}>
        <TurnStatus session={session} sending={outgoing?.sending === true} />
        <div className="ch-transcript">
          <DraftActionsContext value={actions}>
            <WorkflowDraftContext value={flow?.actions ?? null}>
              <ReplyReadersContext value={readers}>
                <ConversationTab sessionId={session.id} session={session} outgoing={outgoing} onReattach={(refs) => refs.forEach(copy)} />
              </ReplyReadersContext>
            </WorkflowDraftContext>
          </DraftActionsContext>
        </div>
        {needsBudgetAnswer(session) && <BudgetPrompt session={session} />}
        {needsResume(session) && <ResumePrompt session={session} ready={agentSwitch.settled} />}
        <Composer sessionId={session.id} send={send} files={files} canSend={canSend} projectId={session.projectId} {...(draft ? { draft } : {})} {...(workflow ? { workflow } : {})} agent={<AgentPicker session={session} agentSwitch={agentSwitch} />} />
      </div>
    </div>
  );
}

/** Khung chat nối engine: `session.get` + realtime `session:<id>`. */
export function ChatPane({ sessionId }: { sessionId: Id }) {
  const { t } = useTranslation('f04');
  const q = useSessionDetail(sessionId);
  if (q.data && q.data.id === sessionId) return <ChatView key={sessionId} session={q.data} />;
  if (q.error) return <p role="alert">{t('loadFailed', { code: toApiError(q.error).code })}</p>;
  return <p role="status">{t('common:status.loading')}</p>;
}
