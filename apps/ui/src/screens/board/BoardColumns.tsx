// Năm cột của bảng (F17 §5; T-17-19).
import { CARD_COLUMNS, type BoardCard, type BoardSnapshot } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../sessions/common/visibleText.ts';
import { CancelCardDialog } from './CancelCardDialog.tsx';
import { CardTile, type CardLocal } from './CardTile.tsx';
import { toColumns } from './model.ts';
import { MoveMenu } from './MoveMenu.tsx';
import { useMoves } from './useMoves.ts';

export interface BoardColumnsProps {
  projectId: string;
  board: BoardSnapshot;
  local: readonly CardLocal[];
  /** Thẻ còn lại sau bộ lọc ở sidebar. */
  shown: readonly BoardCard[];
  /** Mất kết nối: chỉ xem (R24). */
  readOnly: boolean;
}

export function BoardColumns({ projectId, board, local, shown, readOnly }: BoardColumnsProps) {
  const { t } = useTranslation('f17');
  const moves = useMoves(projectId, board);
  const visible = toColumns(shown);
  const names = new Map(board.members.map((m) => [m.id, m.name]));
  const locals = new Map(local.map((l) => [l.cardId, l]));

  const tile = (row: BoardCard) => {
    const { id, assigneeId } = row.card;
    return (
      <CardTile
        key={id}
        row={row}
        code={moves.code(row)}
        assignee={assigneeId === null ? null : (names.get(assigneeId) ?? null)}
        local={locals.get(id)}
        menu={
          <MoveMenu
            card={row.card}
            code={moves.code(row)}
            hasOpenSprint={moves.hasOpenSprint}
            disabled={readOnly}
            onMove={(to) => moves.moveTo(row, to)}
          />
        }
      />
    );
  };
  return (
    <>
      <p role="status" className="sh-hint bd-notice">{moves.notice?.error === false && moves.notice.text}</p>
      {moves.notice?.error && <p role="alert" className="sh-error-line">{moves.notice.text}</p>}
      <div ref={moves.root} className="bd-columns" tabIndex={-1}>
        {CARD_COLUMNS.map((c) => (
          <section key={c} aria-labelledby={`bd-col-${c}`}>
            <h2 id={`bd-col-${c}`}>
              {t(`column.${c}`)} <span className="sh-hint">{visible[c].length}</span>
            </h2>
            {visible[c].length === 0 ? <p className="sh-hint">{t('card.empty')}</p> : <ul>{visible[c].map(tile)}</ul>}
          </section>
        ))}
      </div>
      {moves.cancelling && (
        <CancelCardDialog
          code={moves.code(moves.cancelling)}
          title={visibleName(moves.cancelling.card.title)}
          onClose={moves.closeCancel}
          onConfirm={() => moves.cancelling && moves.confirmCancel(moves.cancelling)}
        />
      )}
    </>
  );
}
