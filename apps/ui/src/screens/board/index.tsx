// Màn Bảng việc (F17 §5, F16 R2; T-17-18): khung màn, sidebar, trang hướng dẫn nối trạm.
import type { ApiOutput, BoardCard, BoardSnapshot } from '@aidev/contracts';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ScreenHead } from '../../components/ScreenHead.tsx';
import { toApiError } from '../../engine/transport.ts';
import { UnsavedMark } from '../../components/UnsavedMark.tsx';
import { useShell } from '../../shell/context.tsx';
import { useDraftStore } from '../../shell/drafts.ts';
import { NoProjectGate } from '../../shell/screen-project/NoProjectGate.tsx';
import { useScreenProject } from '../../shell/screen-project/useScreenProject.ts';
import { visibleName } from '../sessions/common/visibleText.ts';
import { useSettings } from '../settings/hooks.ts';
import { BoardColumns } from './BoardColumns.tsx';
import { BoardSidebar } from './BoardSidebar.tsx';
import { CardDetail } from './CardDetail.tsx';
import { CardFormView } from './CardFormView.tsx';
import { CardPanel } from './CardPanel.tsx';
import { ConnectGuide } from './ConnectGuide.tsx';
import { SprintButton } from './SprintButton.tsx';
import { visibleCards, type BoardFilter } from './model.ts';
import { cardDraftKey } from './useCardForm.ts';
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

/** Khung bên phải của một thẻ: xem, hoặc sửa. Còn chữ chưa lưu thì mở lại ở form. */
function OpenCard({ projectId, row, board, readOnly, onClose }: { projectId: string; row: BoardCard; board: BoardSnapshot; readOnly: boolean; onClose(): void }) {
  const { t } = useTranslation('f17');
  const draftKey = cardDraftKey(projectId, row.card.id);
  const drafts = useDraftStore();
  const [editing, setEditing] = useState(() => drafts.count(draftKey) > 0);
  const { card } = row;
  const code = `${board.project.key}-${card.number}`;
  return (
    <CardPanel key={String(editing)} title={`${code} ${visibleName(card.title)}`} badge={t(`column.${card.state}`)} onClose={onClose}>
      {card.state !== 'done' && card.state !== 'cancelled' && (
        <div>
          <button type="button" className="sh-btn" disabled={readOnly && !editing} onClick={() => setEditing(!editing)}>
            {t(editing ? 'form.view' : 'form.edit')}
          </button>
          <UnsavedMark prefix={draftKey} />
        </div>
      )}
      {editing ? (
        <CardFormView projectId={projectId} card={card} code={code} board={board} readOnly={readOnly} onSaved={() => setEditing(false)} />
      ) : (
        <CardDetail row={row} code={code} board={board} />
      )}
    </CardPanel>
  );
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

function BoardView({ projectId, data: { board, local }, connected }: { projectId: string; data: Loaded; connected: boolean }) {
  const { t } = useTranslation('f17');
  const head = useContext(HeadSlot);
  const { openId, open, close } = useOpenCard();
  const row = board.cards.find((c) => c.card.id === openId);
  const me = useSettings().data?.board?.joined?.memberId ?? null;
  const [filter, setFilter] = useBoardFilter(board);
  return (
    <>
      <BoardSidebar board={{ sprints: board.sprints, filter, onChange: setFilter, sprintButton: <SprintButton projectId={projectId} board={board} readOnly={!connected} /> }} />
      {head && createPortal(
        <button type="button" className="sh-btn sh-btn-primary bd-add" disabled={!connected} onClick={() => open(NEW)}>
          {t('form.add')}
        </button>,
        head,
      )}
      <div className={row || openId === NEW ? 'bd-body bd-body-open' : 'bd-body'}>
        <div className="bd-main">
          <BoardColumns projectId={projectId} board={board} local={local} shown={visibleCards(board.cards, filter, me)} readOnly={!connected} openId={openId} onOpen={open} />
        </div>
        {row && <OpenCard key={row.card.id} projectId={projectId} row={row} board={board} readOnly={!connected} onClose={close} />}
        {openId === NEW && (
          <CardPanel title={t('form.newTitle')} onClose={close}>
            <CardFormView projectId={projectId} card={null} code={t('form.newCode')} board={board} readOnly={!connected} onSaved={open} />
          </CardPanel>
        )}
      </div>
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
  const { projectId } = useScreenProject();
  if (status.data && status.data.connection !== 'not_joined') {
    return (
      <NoProjectGate>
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
      <ScreenHead id="bd-title" title={t('f16:screen.board')} actions={<div ref={setSlot} />} />
      <HeadSlot value={slot}>
        <BoardBody />
      </HeadSlot>
    </section>
  );
}
