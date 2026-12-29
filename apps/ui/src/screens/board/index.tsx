// Màn Bảng việc (F17 §5, F16 R2; T-17-18): khung màn, sidebar và trang hướng dẫn nối trạm. Năm cột thẻ thay phần đếm ở T-17-19.
import { CARD_COLUMNS, type BoardSnapshot } from '@aidev/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScreenHead } from '../../components/ScreenHead.tsx';
import { toApiError } from '../../engine/transport.ts';
import { useShell } from '../../shell/context.tsx';
import { NoProjectGate } from '../../shell/screen-project/NoProjectGate.tsx';
import { useScreenProject } from '../../shell/screen-project/useScreenProject.ts';
import { useSettings } from '../settings/hooks.ts';
import { BoardSidebar } from './BoardSidebar.tsx';
import { ConnectGuide } from './ConnectGuide.tsx';
import { visibleCards, type BoardFilter } from './filter.ts';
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

function BoardView({ board }: { board: BoardSnapshot }) {
  const { t } = useTranslation('f17');
  const me = useSettings().data?.board?.joined?.memberId ?? null;
  const [filter, setFilter] = useState<BoardFilter>(() => ({ sprintId: board.sprints.find((s) => s.state === 'open')?.id ?? null, mine: false }));
  const cards = visibleCards(board.cards, filter, me);
  return (
    <>
      <BoardSidebar board={{ sprints: board.sprints, filter, onChange: setFilter }} />
      <dl className="bd-columns" aria-label={t('main.cards')}>
        {CARD_COLUMNS.map((c) => (
          <div key={c} className="sh-card">
            <dt>{t(`column.${c}`)}</dt>
            <dd>{cards.filter(({ card }) => card.state === c).length}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

function ProjectBoard({ projectId, connected }: { projectId: string; connected: boolean }) {
  const { t } = useTranslation('f17');
  const { navigate } = useShell();
  const q = useBoard(projectId);
  if (q.data?.board) return <BoardView board={q.data.board} />;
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
