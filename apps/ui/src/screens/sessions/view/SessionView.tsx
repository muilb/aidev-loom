// Màn một session (F03 Phase 1: R1 header, R4 tab Hội thoại, R9 đổi session, R10 chat dùng chung khung;
// Phase 2: R2 dải bước — bấm bước lọc tab theo step run của bước đó).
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
import { StepStrip, type StepFilter } from '../steps/StepStrip.tsx';
import { ConversationTab } from '../transcript/ConversationTab.tsx';
import './view.css';

function WorkflowSessionView({ session }: { session: SessionDetail }) {
  const { t } = useTranslation('f03');
  const [filter, setFilter] = useState<StepFilter | null>(null);
  return (
    <div className="sv">
      <SessionHeader session={session} />
      <StepStrip sessionId={session.id} selected={filter} onSelect={setFilter} />
      {filter !== null && (
        <p className="sv-filter" role="status">
          {t('steps.filtered', { step: filter.stepId })}
          <button type="button" onClick={() => setFilter(null)}>
            {t('steps.clearFilter')}
          </button>
        </p>
      )}
      <div className="sv-body">
        <ConversationTab key={filter?.stepRunId ?? 'all'} sessionId={session.id} {...(filter === null ? {} : { stepRunId: filter.stepRunId })} />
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
