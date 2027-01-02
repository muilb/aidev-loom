// Màn Bảng việc (F17 §5, F16 R2; T-17-18): khung màn, sidebar, trang hướng dẫn nối trạm.
import type { ApiOutput, BoardSnapshot, BoardStatus } from '@aidev/contracts';
import { createContext, useContext, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { RenderGuard } from '../../components/RenderGuard.tsx';
import { ScreenHead } from '../../components/ScreenHead.tsx';
import { toApiError } from '../../engine/transport.ts';
import { useScreenTarget, useShell } from '../../shell/context.tsx';
import { NoProjectGate } from '../../shell/screen-project/NoProjectGate.tsx';
import { useScreenProject } from '../../shell/screen-project/useScreenProject.ts';
import { useSettings } from '../settings/hooks.ts';
import { waitingForMe } from './accept-model.ts';
import { AcceptView } from './AcceptView.tsx';
import { AddMenu } from './AddMenu.tsx';
import { BoardColumns } from './BoardColumns.tsx';
import { BoardSidebar } from './BoardSidebar.tsx';
import { ConnectGuide } from './ConnectGuide.tsx';
import { ConnectionBand } from './ConnectionBand.tsx';
import { TableDrafts } from './drafts/TableDrafts.tsx';
import { notesSprint } from './notes/notes-model.ts';
import { CloseView } from './close/CloseView.tsx';
import type { CloseWhat } from './close/useCloseView.ts';
import { NotesView } from './notes/NotesView.tsx';
import { useSprintNotes } from './notes/useSprintNotes.ts';
import { PlanView } from './plan/PlanView.tsx';
import { RunButtons, WaitLine } from './RunBar.tsx';
import { SprintButton } from './SprintButton.tsx';
import { SprintLine } from './SprintLine.tsx';
import { OpenCard } from './OpenCard.tsx';
import { NEW_CARD, useOpenCard } from './useOpenCard.ts';
import { visibleCards, type BoardFilter } from './model.ts';
import { useBoard, useBoardEvents, useBoardStatus } from './useBoard.ts';
import { useBoardPage, type BoardPage } from './useBoardPage.ts';
import './board.css';

function LoadError({ error }: { error: unknown }) {
  const { t } = useTranslation('f17');
  const { code, reason } = toApiError(error);
  return (
    <p className="sh-error-line" role="alert">
      {/* `not_implemented`: màn vào app trước phần engine, không để người dùng tưởng là hỏng. */}
      {reason === 'not_implemented' || reason === 'board_too_large' ? t(`error.${reason}`) : t('main.loadError', { code })}
    </p>
  );
}

type Loaded = ApiOutput<'board.get'> & { board: object };

/** Chỗ đặt nút ở đầu trang; bảng nằm sâu hơn đầu trang nhiều tầng. */
const HeadSlot = createContext<HTMLElement | null>(null);
/** Bộ lọc của bảng. Sprint mở hay đóng, ở máy này hay nơi khác, thì bảng theo sprint đang mở. */
function useBoardFilter(board: BoardSnapshot) {
  const current = board.sprints.find((s) => s.state === 'open')?.id ?? null;
  const [followed, setFollowed] = useState(current);
  const [filter, setFilter] = useState<BoardFilter>({ sprintId: current, mine: false });
  if (followed !== current) {
    setFollowed(current);
    setFilter({ ...filter, sprintId: current });
  }
  return [filter, setFilter] as const;
}

function BoardView({ projectId, data: { board, local }, connected }: { projectId: string; data: Loaded; connected: boolean }) {
  const { t } = useTranslation('f17');
  const head = useContext(HeadSlot);
  const { openId, open, close, onKeyDown } = useOpenCard();
  const isOpen = openId === NEW_CARD || board.cards.some((c) => c.card.id === openId);
  const me = useSettings().data?.board?.joined?.memberId ?? null;
  const [filter, setFilter] = useBoardFilter(board);
  const { page, open: openPage, close: closePage, buttons } = useBoardPage();
  // Đang ở màn Ghi nhớ thì giữ đúng sprint lúc mở: bộ lọc tự sang sprint khác khi sprint đóng hay mở.
  const [notesOf, setNotesOf] = useState<string | null>(null);
  const sprint = (page === 'notes' ? board.sprints.find((s) => s.id === notesOf) : undefined) ?? notesSprint(board, filter.sprintId);
  const notes = useSprintNotes(projectId, sprint?.id, connected);
  const noteCount = notes.data?.sprint?.notes.filter((n) => n.state === 'open').length;
  const { target, layout, toggleSidebar } = useShell();
  /** Màn đóng sprint giữ sprint của nó: đóng xong thì bảng chuyển sang sprint mới. */
  const [closing, setClosing] = useState<{ sprintId: string; what: CloseWhat; from: BoardPage | null } | null>(null);
  const openClose = (sprintId: string, what: CloseWhat, from: BoardPage | null = null) => {
    setClosing({ sprintId, what, from });
    openPage('close');
    if (layout !== 'wide') toggleSidebar(true); // cửa sổ hẹp: nút vừa bấm nằm ở lớp phủ đang che màn này
  };
  const closingSprint = board.sprints.find((s) => s.id === closing?.sprintId);
  const waiting = waitingForMe(board.cards, local, me);
  useScreenTarget('plan', projectId, () => openPage('plan'));
  const wanted = target?.kind === 'card' ? target.id : '';
  useScreenTarget('card', wanted, () => (closePage(), open(wanted)));
  const pickFilter = (next: BoardFilter) => {
    setFilter(next);
    if (next.sprintId !== filter.sprintId) setNotesOf(next.sprintId);
  };
  return (
    <>
      <BoardSidebar board={{ sprints: board.sprints, filter, onChange: pickFilter, sprintButton: <SprintButton projectId={projectId} board={board} readOnly={!connected} button={buttons.close} onCloseSprint={(id) => openClose(id, 'close')} /> }} />
      {head && page === null && createPortal(
        <div className="bd-actions">
          <button ref={buttons.plan} type="button" className="sh-btn" onClick={() => openPage('plan')}>
            {t('plan.open')}
          </button>
          {sprint && (
            <button ref={buttons.notes} type="button" className="sh-btn" onClick={() => (setNotesOf(sprint.id), openPage('notes'))}>
              {noteCount === undefined ? t('notes.open') : t('notes.openCount', { count: noteCount })}
            </button>
          )}
          <button ref={buttons.accept} type="button" className="sh-btn" aria-label={t('accept.openLabel', { count: waiting })} disabled={!connected} onClick={() => openPage('accept')}>
            {t('accept.open', { count: waiting })}
          </button>
          <button type="button" className="sh-btn sh-btn-primary bd-add" aria-label={t('form.newTitle')} disabled={!connected} onClick={() => open(NEW_CARD)}>
            {t('form.add')}
          </button>
          <AddMenu projectId={projectId} button={buttons.table} onTable={() => openPage('table')} />
        </div>,
        head,
      )}
      <RenderGuard area="main" resetKey={`${page ?? ''}:${openId ?? ''}`}>
        {page === 'accept' && <AcceptView projectId={projectId} board={board} readOnly={!connected} onClose={closePage} />}
        {page === 'plan' && <PlanView projectId={projectId} board={board} local={local} me={me} offline={!connected} onLessons={(id) => openClose(id, 'choose', 'plan')} onClose={closePage} />}
        {page === 'notes' && sprint && <NotesView key={sprint.id} projectId={projectId} board={board} sprint={sprint} me={me} readOnly={!connected} q={notes} onLessons={(what) => openClose(sprint.id, what, 'notes')} onClose={closePage} />}
        {page === 'close' && closing && closingSprint && <CloseView key={closing.sprintId} projectId={projectId} board={board} sprint={closingSprint} what={closing.what} readOnly={!connected} onClose={() => (closing.from === null ? closePage() : openPage(closing.from))} />}
        {page === 'table' && <TableDrafts projectId={projectId} members={board.members} onClose={closePage} />}
        {page === null && (
        <div className={isOpen ? 'bd-body bd-body-open' : 'bd-body'} onKeyDown={onKeyDown}>
          <div className="bd-main">
            <SprintLine sprint={board.sprints.find((s) => s.id === filter.sprintId)} />
            <BoardColumns projectId={projectId} board={board} local={local} shown={visibleCards(board.cards, filter, me)} sprintId={filter.sprintId} me={me} readOnly={!connected} openId={openId} onOpen={open} />
          </div>
          {openId !== null && <OpenCard key={openId} projectId={projectId} openId={openId} local={local} board={board} readOnly={!connected} onOpen={open} onClose={close} />}
        </div>
        )}
      </RenderGuard>
    </>
  );
}

function ProjectBoard({ projectId, q, connection }: { projectId: string; q: ReturnType<typeof useBoard>; connection: BoardStatus['connection'] }) {
  const { t } = useTranslation('f17');
  const { navigate } = useShell();
  const connected = connection === 'online';
  if (q.data?.board) return <BoardView projectId={projectId} data={{ ...q.data, board: q.data.board }} connected={connected} />;
  return (
    <>
      <BoardSidebar />
      {q.isPending ? (
        <p role="status">{t('common:status.loading')}</p>
      ) : q.isError ? (
        <LoadError error={q.error} />
      ) : connected ? (
        <div className="bd-empty">
          <p>{t('unlinked.text')}</p>
          <button type="button" className="sh-btn" onClick={() => navigate('projects', projectId)}>
            {t('unlinked.open')}
          </button>
        </div>
      ) : (
        <p>{t(connection === 'revoked' ? 'main.revoked' : 'main.offline')}</p>
      )}
    </>
  );
}

function ProjectBody({ projectId, status }: { projectId: string; status: BoardStatus }) {
  const q = useBoard(projectId, useShell().activeScreen === 'board');
  return (
    <>
      {/* Mỗi project có giờ cập nhật riêng (R24). */}
      <ConnectionBand status={status} syncedAt={q.data?.syncedAt ?? null} />
      <WaitLine status={status} />
      <ProjectBoard projectId={projectId} q={q} connection={status.connection} />
    </>
  );
}

function BoardBody() {
  const { t } = useTranslation('f17');
  const status = useBoardStatus();
  const head = useContext(HeadSlot);
  const { projectId } = useScreenProject();
  if (status.data && status.data.connection !== 'not_joined') {
    return (
      <NoProjectGate>
        {head && createPortal(<RunButtons status={status.data} />, head)}
        {projectId === null ? (
          <>
            <ConnectionBand status={status.data} syncedAt={status.data.syncedAt} />
            <WaitLine status={status.data} />
            <BoardSidebar />
            <p>{t('main.noProject')}</p>
          </>
        ) : (
          <ProjectBody key={projectId} projectId={projectId} status={status.data} />
        )}
      </NoProjectGate>
    );
  }
  return (
    <>
      <BoardSidebar />
      {status.data ? <ConnectGuide /> : status.isError ? <LoadError error={status.error} /> : <p role="status">{t('common:status.loading')}</p>}
    </>
  );
}

export default function BoardScreen() {
  const { t } = useTranslation('f17');
  useBoardEvents();
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  return (
    <section className="bd" aria-labelledby="bd-title">
      <ScreenHead id="bd-title" title={t('f16:screen.board')} actions={<div ref={setSlot} className="bd-actions" />} />
      <HeadSlot value={slot}>
        <BoardBody />
      </HeadSlot>
    </section>
  );
}
