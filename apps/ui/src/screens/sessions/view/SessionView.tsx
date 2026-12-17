// Màn một session (F03 Phase 1: R1 header, R4 tab Hội thoại, R9 đổi session, R10 chat dùng chung khung;
// Phase 2: R2 dải bước — bấm bước lọc tab theo step run của bước đó; R5 tab Thay đổi kèm số file).
// R9 / AC-03-04 — đổi qua session khác chỉ đổi thứ đang xem:
// - `key={sessionId}` dựng lại toàn bộ cây con → state cục bộ của A (ô sửa tiêu đề, hộp thoại Huỷ, ô nhập chat) bị bỏ ngay;
// - mọi dữ liệu chỉ hiện khi `data.id === sessionId` → không thời điểm nào header của A nằm dưới id của B;
// - effect subscribe `session:<A>` huỷ khi unmount, mở `session:<B>` (cùng một kết nối, NFR-03);
// - rời A không gửi command nào cho A (chỉ Dừng / Dừng lượt do người dùng bấm mới gửi).
import { CHAT_WORKFLOW_ID, type Id, type SessionDetail } from '@aidev/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../../engine/transport.ts';
import { ChatView } from '../chat/ChatView.tsx';
import { SessionHeader } from '../header/SessionHeader.tsx';
import { useSessionDetail } from '../header/useSessionDetail.ts';
import { ChangesTab } from '../changes/ChangesTab.tsx';
import { diffFileCount } from '../changes/model.ts';
import { useSessionDiff } from '../changes/useSessionDiff.ts';
import { StepStrip, type StepFilter } from '../steps/StepStrip.tsx';
import { ConversationTab } from '../transcript/ConversationTab.tsx';
import { SessionTabs, type SessionTab } from './SessionTabs.tsx';
import './view.css';

type TabKey = 'conversation' | 'changes';

/**
 * Tab Thay đổi (R5): ẩn khi session không có workspace (`git: null`, R10), khi engine chưa điền `git` (vắng = chưa biết,
 * contract `SessionDetail.git`) hoặc engine chưa có `session.diff`.
 */
function useTabs(session: SessionDetail) {
  const { t } = useTranslation('f03');
  const hasWorkspace = session.git !== null && session.git !== undefined;
  const diff = useSessionDiff(session.id, hasWorkspace);
  const diffCode = diff.error ? toApiError(diff.error).code : null;
  const hasChanges = hasWorkspace && diffCode !== 'unsupported' && diffCode !== 'not_found';
  const tabs: SessionTab<TabKey>[] = [{ key: 'conversation', label: t('transcript.label') }];
  if (hasChanges) tabs.push({ key: 'changes', label: diff.data ? t('tabs.changesCount', { count: diffFileCount(diff.data) }) : t('tabs.changes') });
  return { tabs, diff };
}

function WorkflowSessionView({ session }: { session: SessionDetail }) {
  const { t } = useTranslation('f03');
  const [filter, setFilter] = useState<StepFilter | null>(null);
  const [tab, setTab] = useState<TabKey>('conversation');
  const { tabs, diff } = useTabs(session);
  const active = tabs.some((x) => x.key === tab) ? tab : 'conversation';
  return (
    <div className="sv">
      <SessionHeader session={session} />
      <StepStrip sessionId={session.id} selected={filter} onSelect={setFilter} />
      {filter !== null && active === 'conversation' && (
        <p className="sv-filter" role="status">
          {t('steps.filtered', { step: filter.stepId })}
          <button type="button" onClick={() => setFilter(null)}>
            {t('steps.clearFilter')}
          </button>
        </p>
      )}
      <div className="sv-body">
        <SessionTabs<TabKey> label={t('tabs.label')} tabs={tabs} active={active} onChange={setTab}>
          {active === 'changes' ? (
            <ChangesTab sessionId={session.id} diff={diff} />
          ) : (
            <ConversationTab key={filter?.stepRunId ?? 'all'} sessionId={session.id} {...(filter === null ? {} : { stepRunId: filter.stepRunId })} />
          )}
        </SessionTabs>
      </div>
    </div>
  );
}

function SessionPane({ sessionId }: { sessionId: Id }) {
  const { t } = useTranslation('f03');
  const q = useSessionDetail(sessionId);
  const s = q.data;
  if (s && s.id === sessionId) return s.workflow.id === CHAT_WORKFLOW_ID ? <ChatView session={s} /> : <WorkflowSessionView session={s} />;
  if (q.error) return <p role="alert">{t('view.loadFailed', { code: toApiError(q.error).code })}</p>;
  return <p role="status">{t('common:status.loading')}</p>;
}

/** Khung chính khi chọn một session (cây F01 / danh sách Chats). */
export function SessionView({ sessionId }: { sessionId: Id }) {
  return <SessionPane key={sessionId} sessionId={sessionId} />;
}
