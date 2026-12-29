// Màn Bảng việc (F17 §5, F16 R2; T-17-18): khung màn, sidebar, trang hướng dẫn nối trạm.
import type { ApiOutput } from '@aidev/contracts';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScreenHead } from '../../components/ScreenHead.tsx';
import { toApiError } from '../../engine/transport.ts';
import { useShell } from '../../shell/context.tsx';
import { NoProjectGate } from '../../shell/screen-project/NoProjectGate.tsx';
import { useScreenProject } from '../../shell/screen-project/useScreenProject.ts';
import { visibleName } from '../sessions/common/visibleText.ts';
import { useSettings } from '../settings/hooks.ts';
import { BoardColumns } from './BoardColumns.tsx';
import { BoardSidebar } from './BoardSidebar.tsx';
import { CardDetail } from './CardDetail.tsx';
import { CardPanel } from './CardPanel.tsx';
import { ConnectGuide } from './ConnectGuide.tsx';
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

/** Thẻ đang mở; đóng thì focus về đúng thẻ đó trên bảng (NFR-09). */
function useOpenCard() {
  const [openId, setOpenId] = useState<string | null>(null);
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (openId === null && last.current !== null) document.querySelector<HTMLElement>(`[data-card="${last.current}"] .bd-card-title`)?.focus();
    last.current = openId;
  }, [openId]);
  return { openId, open: setOpenId, close: () => setOpenId(null) };
}

function BoardView({ projectId, data: { board, local }, connected }: { projectId: string; data: Loaded; connected: boolean }) {
  const { t } = useTranslation('f17');
  const { openId, open, close } = useOpenCard();
  const row = board.cards.find((c) => c.card.id === openId);
  const code = row ? `${board.project.key}-${row.card.number}` : '';
  const me = useSettings().data?.board?.joined?.memberId ?? null;
  const [filter, setFilter] = useState<BoardFilter>(() => ({ sprintId: board.sprints.find((s) => s.state === 'open')?.id ?? null, mine: false }));
  return (
    <>
      <BoardSidebar board={{ sprints: board.sprints, filter, onChange: setFilter }} />
      <div className={row ? 'bd-body bd-body-open' : 'bd-body'}>
        <div className="bd-main">
          <BoardColumns projectId={projectId} board={board} local={local} shown={visibleCards(board.cards, filter, me)} readOnly={!connected} openId={row?.card.id ?? null} onOpen={open} />
        </div>
        {row && (
          <CardPanel key={row.card.id} title={`${code} ${visibleName(row.card.title)}`} badge={t(`column.${row.card.state}`)} onClose={close}>
            <CardDetail row={row} code={code} board={board} />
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
  return (
    <section className="bd" aria-labelledby="bd-title">
      <ScreenHead id="bd-title" title={t('f16:screen.board')} />
      <BoardBody />
    </section>
  );
}
