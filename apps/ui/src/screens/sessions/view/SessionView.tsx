// Màn một session (F03 Phase 1: R1 header, R4 tab Hội thoại, R9 đổi session, R10 chat dùng chung khung;
// Phase 2: R3 thẻ "Cần bạn", là cột cạnh tab hoặc thanh trên tab theo bề rộng (R3b); R2 dải bước — bấm bước lọc tab theo step run của bước đó; R5 tab Thay đổi kèm số file; R6 tab Kiểm tra lọc theo bước;
// R7 tab Sự kiện).
// R9 / AC-03-04 — đổi qua session khác chỉ đổi thứ đang xem:
// - `key={sessionId}` dựng lại toàn bộ cây con → state cục bộ của A (ô sửa tiêu đề, hộp thoại Huỷ, ô nhập chat) bị bỏ ngay;
// - mọi dữ liệu chỉ hiện khi `data.id === sessionId` → không thời điểm nào header của A nằm dưới id của B;
// - effect subscribe `session:<A>` huỷ khi unmount, mở `session:<B>` (cùng một kết nối, NFR-03);
// - rời A không gửi command nào cho A (chỉ Dừng / Dừng lượt do người dùng bấm mới gửi).
import { CHAT_WORKFLOW_ID, type Id, type SessionDetail } from '@aidev/contracts';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngineConnection } from '../../../engine/connection.tsx';
import { toApiError } from '../../../engine/transport.ts';
import type { ScreenTarget } from '../../../shell/context.tsx';
import { ChatView } from '../chat/ChatView.tsx';
import { SessionHeader } from '../header/SessionHeader.tsx';
import { useSessionDetail } from '../header/useSessionDetail.ts';
import { ChangesTab, RoundChanges } from '../changes/ChangesTab.tsx';
import { ChecksTab } from '../checks/ChecksTab.tsx';
import type { DiffTarget } from '../checks/ReviewCards.tsx';
import { useSessionChecks } from '../checks/useSessionChecks.ts';
import { useSessionReviews } from '../checks/useSessionReviews.ts';
import { GitConfigFailure } from '../git-config/GitConfigFailure.tsx';
import { RemoteChanged } from '../git-config/RemoteChanged.tsx';
import { PushBlocked } from '../../pr-feedback/PushBlocked.tsx';
import { PrHead } from '../../pr-review/PrHead.tsx';
import { NeedYou } from '../need-you/NeedYou.tsx';
import type { CardTarget } from '../../../components/approval/blocks.tsx';
import { diffFileCount } from '../changes/model.ts';
import { useSessionDiff, type DiffRange } from '../changes/useSessionDiff.ts';
import { EventsTab } from '../events/EventsTab.tsx';
import { useSessionEvents } from '../events/useSessionEvents.ts';
import { ChangesLimit } from '../steps/ChangesLimit.tsx';
import { StuckReview } from '../steps/StuckReview.tsx';
import { StepStrip, type StepFilter } from '../steps/StepStrip.tsx';
import { ConversationTab } from '../transcript/ConversationTab.tsx';
import { LiveStatus } from '../live/LiveStatus.tsx';
import { liveOf } from '../live/model.ts';
import { useSessionSteps } from '../steps/useSessionSteps.ts';
import { SessionTabs, type SessionTab } from './SessionTabs.tsx';
import { useEventReveal } from './useEventReveal.ts';
import { useTab, type TabKey } from './useTab.ts';
import './view.css';

/** Tab áp bộ lọc bước của dải bước (R2). */
const FILTERED_TABS: ReadonlySet<TabKey> = new Set(['conversation', 'checks']);

/**
 * Tab Thay đổi (R5): ẩn khi session không có workspace (`git: null`, R10), khi engine chưa điền `git` (vắng = chưa biết,
 * contract `SessionDetail.git`) hoặc engine chưa có `session.diff`.
 * Tab Kiểm tra (R6): chỉ hiện khi engine trả lời `session.checks` (engine trước T-03-10 trả `unsupported`).
 * Tab Sự kiện (R7): luôn có (`session.events` có từ Phase 1), chỉ tải khi mở tab.
 */
function useTabs(session: SessionDetail, filter: StepFilter | null) {
  const { t } = useTranslation('f03');
  const hasWorkspace = session.git !== null && session.git !== undefined;
  const diff = useSessionDiff(session.id, hasWorkspace);
  const checks = useSessionChecks(session.id, filter?.stepRunId);
  const reviews = useSessionReviews(session.id, filter?.stepRunId);
  // Chỉ hiện khi đã biết engine có `session.checks` (tránh tab hiện rồi biến mất với engine chưa hỗ trợ). Đã biết thì nhớ
  // theo session: lúc tải lại `error` về null, không được gỡ tab (màn nhảy về Hội thoại).
  const [checksKnownFor, setChecksKnownFor] = useState<Id | null>(null);
  const checksAnswered = checks.data !== undefined || (checks.error !== null && toApiError(checks.error).code !== 'unsupported');
  if (checksAnswered && checksKnownFor !== session.id) setChecksKnownFor(session.id);
  const showChecks = checksAnswered || checksKnownFor === session.id;
  const diffCode = diff.error ? toApiError(diff.error).code : null;
  const hasChanges = hasWorkspace && diffCode !== 'unsupported' && diffCode !== 'not_found';
  const tabs: SessionTab<TabKey>[] = [{ key: 'conversation', label: t('transcript.label') }];
  if (hasChanges) tabs.push({ key: 'changes', label: diff.data ? t('tabs.changesCount', { count: diffFileCount(diff.data) }) : t('tabs.changes') });
  if (showChecks) tabs.push({ key: 'checks', label: t('tabs.checks') });
  tabs.push({ key: 'events', label: t('tabs.events') });
  return { tabs, diff, checks, reviews };
}

type SessionLinks = {
  onOpenInNewWindow?: ((sessionId: Id) => void) | undefined;
  /** Mở session khác từ màn này (session con, R3). */
  onOpenSession?: ((sessionId: Id) => void) | undefined;
  /** Đích `event` của lần điều hướng này (từ màn Audit, F13 R5). Chat không có tab Sự kiện nên bỏ qua. */
  eventTarget?: ScreenTarget | null;
};

const CARD_TAB: Record<CardTarget['kind'], TabKey> = { plan: 'conversation', diff: 'changes', checks: 'checks' };

function WorkflowSessionView({ session, onOpenInNewWindow, onOpenSession, eventTarget = null }: { session: SessionDetail } & SessionLinks) {
  const { t } = useTranslation('f03');
  const [filter, setFilter] = useState<StepFilter | null>(null);
  // File mở từ thẻ (dòng vi phạm policy, F08 R10); object mới cho mỗi lần bấm. Tự đổi tab thì bỏ.
  const [openFile, setOpenFile] = useState<DiffTarget | null>(null);
  // Vòng đang xem riêng ở tab Thay đổi (R12). Tự đổi tab thì về diff cả session.
  const [round, setRound] = useState<DiffRange | null>(null);
  const { tabs, diff, checks, reviews } = useTabs(session, filter);
  const [tab, setTab] = useTab(session, Boolean(checks.data?.length || reviews.data?.length));
  const { up } = useEngineConnection();
  const active = tabs.some((x) => x.key === tab) ? tab : 'conversation';
  const events = useSessionEvents(session.id, active === 'events');
  const stepsQuery = useSessionSteps(session.id);
  const steps = stepsQuery.data;
  const focusApproval = useRef<() => void>(null);
  const { reveal, clear } = useEventReveal(eventTarget, () => setTab('events'));
  const openTab = (key: TabKey) => {
    setTab(key);
    setOpenFile(null);
    setRound(null);
    clear();
  };
  const openFromCard = (target: CardTarget) => {
    // Bỏ lọc theo bước: phần thẻ nhắc tới có thể thuộc bước khác.
    setFilter(null);
    openTab(CARD_TAB[target.kind]);
    setOpenFile(target.kind === 'diff' && target.file !== undefined ? { path: target.file, line: null } : null);
  };
  const diffFiles = new Set(diff.data?.files.map((f) => f.path));
  const openDiff = (target: DiffTarget) => {
    openTab('changes');
    setOpenFile(target);
  };
  const openRound = (range: DiffRange) => {
    openTab('changes');
    setRound(range);
  };
  return (
    <div className="sv">
      <SessionHeader session={session} steps={steps} onOpenInNewWindow={onOpenInNewWindow} onOpenApproval={() => focusApproval.current?.()} />
      <StepStrip sessionId={session.id} stepsQuery={stepsQuery} waiting={session} selected={filter} onSelect={setFilter} onOpenDiff={tabs.some((x) => x.key === 'changes') ? openRound : undefined} />
      <PrHead session={session} />
      <GitConfigFailure session={session} />
      <RemoteChanged session={session} />
      <PushBlocked session={session} />
      <ChangesLimit session={session} steps={steps} />
      <StuckReview session={session} steps={steps} />
      <div className="sv-main">
        <NeedYou session={session} onOpen={openFromCard} onOpenSession={onOpenSession} focusRef={focusApproval} />
        <div className="sv-content">
          {filter !== null && FILTERED_TABS.has(active) && (
            <p className="sv-filter" role="status">
              {t('steps.filtered', { step: filter.stepId })}
              <button type="button" onClick={() => setFilter(null)}>
                {t('steps.clearFilter')}
              </button>
            </p>
          )}
          <div className="sv-body">
            <SessionTabs<TabKey> label={t('tabs.label')} tabs={tabs} active={active} onChange={openTab}>
              {active === 'changes' && round !== null ? (
                <RoundChanges key={round.iteration} sessionId={session.id} range={round} onLeave={() => setRound(null)} />
              ) : active === 'changes' ? (
                <ChangesTab sessionId={session.id} diff={diff} openFile={openFile} />
              ) : active === 'checks' ? (
                <ChecksTab q={checks} reviews={reviews} filtered={filter !== null} diff={{ has: (path) => diffFiles.has(path), open: openDiff }} fromPr={session.fromPr} />
              ) : active === 'events' ? (
                <EventsTab q={events} onOpen={openFromCard} reveal={reveal} />
              ) : (
                <ConversationTab key={filter?.stepRunId ?? 'all'} sessionId={session.id} session={session} steps={steps} {...(filter === null ? {} : { stepRunId: filter.stepRunId })} />
              )}
            </SessionTabs>
            {/* Tab Hội thoại tự vẽ dòng này ngay dưới dòng cuối; tab khác chỉ biết tới mức bước. */}
            {active !== 'conversation' && <LiveStatus live={liveOf({ session, steps, entries: null, engineDown: !up })} />}
          </div>
        </div>
      </div>
    </div>
  );
}

function SessionPane({ sessionId, ...links }: { sessionId: Id } & SessionLinks) {
  const { t } = useTranslation('f03');
  const q = useSessionDetail(sessionId);
  const s = q.data;
  if (s && s.id === sessionId) return s.workflow.id === CHAT_WORKFLOW_ID ? <ChatView key={s.id} session={s} /> : <WorkflowSessionView session={s} {...links} />;
  if (q.error) return <p role="alert">{t('view.loadFailed', { code: toApiError(q.error).code })}</p>;
  return <p role="status">{t('common:status.loading')}</p>;
}

/** Khung chính khi chọn một session (cây F01 / danh sách Chats). */
export function SessionView(props: { sessionId: Id } & SessionLinks) {
  return <SessionPane key={props.sessionId} {...props} />;
}
