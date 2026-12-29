// Màn Bảng việc (F17 §5, F16 R2; T-17-18): khung màn, sidebar, trang hướng dẫn nối trạm.
import type { ApiOutput, BoardSnapshot } from '@aidev/contracts';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ScreenHead } from '../../components/ScreenHead.tsx';
import { toApiError } from '../../engine/transport.ts';
import { useShell } from '../../shell/context.tsx';
import { NoProjectGate } from '../../shell/screen-project/NoProjectGate.tsx';
import { useScreenProject } from '../../shell/screen-project/useScreenProject.ts';
import { useSettings } from '../settings/hooks.ts';
import { waitingForMe } from './accept-model.ts';
import { AcceptView } from './AcceptView.tsx';
import { BoardColumns } from './BoardColumns.tsx';
import { BoardSidebar } from './BoardSidebar.tsx';
import { CardFormView } from './CardFormView.tsx';
import { CardPanel } from './CardPanel.tsx';
import { ConnectGuide } from './ConnectGuide.tsx';
import { ConnectionBand } from './ConnectionBand.tsx';
import { RunButtons, WaitLine } from './RunBar.tsx';
import { SprintButton } from './SprintButton.tsx';
import { OpenCard } from './OpenCard.tsx';
import { visibleCards, type BoardFilter } from './model.ts';
import { useBoard, useBoardEvents, useBoardStatus } from './useBoard.ts';
import './board.css';

function LoadError({ error }: { error: unknown }) {
  const { t } = useTranslation('f17');
  return (
    <p className="sh-error-line" role="alert">
      {t('main.loadError', { code: toApiError(error).code })}
    </p>
  );
}

type Loaded = ApiOutput<'board.get'> & { board: object };

/** Chỗ đặt nút ở đầu trang; bảng nằm sâu hơn đầu trang nhiều tầng. */
const HeadSlot = createContext<HTMLElement | null>(null);
/** Khung đang mở form thẻ mới; id thẻ là ULID nên không trùng. */
const NEW = 'new';

/** Thẻ đang mở; đóng thì focus về đúng thẻ đó trên bảng (NFR-09). */
function useOpenCard() {
  const [openId, setOpenId] = useState<string | null>(null);
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (openId === null && last.current !== null) document.querySelector<HTMLElement>(last.current === NEW ? '.bd-add' : `[data-card="${last.current}"] .bd-card-title`)?.focus();
    last.current = openId;
  }, [openId]);
  return { openId, open: setOpenId, close: () => setOpenId(null) };
}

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

/** Màn nhận việc thay chỗ của bảng; đóng thì focus về nút đã mở nó. */
function useAcceptView() {
  const [accepting, setAccepting] = useState(false);
  const acceptButton = useRef<HTMLButtonElement>(null);
  const was = useRef(false);
  useEffect(() => {
    if (was.current && !accepting) acceptButton.current?.focus();
    was.current = accepting;
  }, [accepting]);
  return { accepting, setAccepting, acceptButton };
}

function BoardView({ projectId, data: { board, local }, connected }: { projectId: string; data: Loaded; connected: boolean }) {
  const { t } = useTranslation('f17');
  const head = useContext(HeadSlot);
  const { openId, open, close } = useOpenCard();
  const row = board.cards.find((c) => c.card.id === openId);
  const me = useSettings().data?.board?.joined?.memberId ?? null;
  const [filter, setFilter] = useBoardFilter(board);
  const { accepting, setAccepting, acceptButton } = useAcceptView();
  return (
    <>
      <BoardSidebar board={{ sprints: board.sprints, filter, onChange: setFilter, sprintButton: <SprintButton projectId={projectId} board={board} readOnly={!connected} /> }} />
      {head && !accepting && createPortal(
        <div className="bd-actions">
          <button ref={acceptButton} type="button" className="sh-btn" disabled={!connected} onClick={() => setAccepting(true)}>
            {t('accept.open', { count: waitingForMe(board.cards, local, me) })}
          </button>
          <button type="button" className="sh-btn sh-btn-primary bd-add" disabled={!connected} onClick={() => open(NEW)}>
            {t('form.add')}
          </button>
        </div>,
        head,
      )}
      {accepting ? <AcceptView projectId={projectId} board={board} readOnly={!connected} onClose={() => setAccepting(false)} /> : (
      <div className={row || openId === NEW ? 'bd-body bd-body-open' : 'bd-body'}>
        <div className="bd-main">
          <BoardColumns projectId={projectId} board={board} local={local} shown={visibleCards(board.cards, filter, me)} readOnly={!connected} openId={openId} onOpen={open} />
        </div>
        {row && <OpenCard key={row.card.id} projectId={projectId} row={row} local={local.find((l) => l.cardId === row.card.id)} board={board} readOnly={!connected} onClose={close} />}
        {openId === NEW && (
          <CardPanel title={t('form.newTitle')} onClose={close}>
            <CardFormView projectId={projectId} card={null} code={t('form.newCode')} board={board} readOnly={!connected} onSaved={open} />
          </CardPanel>
        )}
      </div>
      )}
    </>
  );
}

function ProjectBoard({ projectId, connected }: { projectId: string; connected: boolean }) {
  const { t } = useTranslation('f17');
  const { navigate } = useShell();
  const q = useBoard(projectId);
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
        <p>{t('main.offline')}</p>
      )}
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
        <ConnectionBand status={status.data} />
        <WaitLine status={status.data} />
        {projectId === null ? (
          <>
            <BoardSidebar />
            <p>{t('main.noProject')}</p>
          </>
        ) : (
          <ProjectBoard key={projectId} projectId={projectId} connected={status.data.connection === 'online'} />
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
