// Năm cột của bảng (F17 §5; T-17-19).
import { CARD_COLUMNS, type BoardCard, type BoardSnapshot } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { CardTile, type CardLocal } from './CardTile.tsx';
import { toColumns } from './model.ts';

export interface BoardColumnsProps {
  board: BoardSnapshot;
  local: readonly CardLocal[];
  /** Thẻ còn lại sau bộ lọc ở sidebar. */
  shown: readonly BoardCard[];
}

export function BoardColumns({ board, local, shown }: BoardColumnsProps) {
  const { t } = useTranslation('f17');
  const visible = toColumns(shown);
  const names = new Map(board.members.map((m) => [m.id, m.name]));
  const locals = new Map(local.map((l) => [l.cardId, l]));

  const tile = (row: BoardCard) => {
    const { id, number, assigneeId } = row.card;
    return <CardTile key={id} row={row} code={`${board.project.key}-${number}`} assignee={assigneeId === null ? null : (names.get(assigneeId) ?? null)} local={locals.get(id)} />;
  };
  return (
    <div className="bd-columns">
      {CARD_COLUMNS.map((c) => (
        <section key={c} aria-labelledby={`bd-col-${c}`}>
          <h2 id={`bd-col-${c}`}>
            {t(`column.${c}`)} <span className="sh-hint">{visible[c].length}</span>
          </h2>
          {visible[c].length === 0 ? <p className="sh-hint">{t('card.empty')}</p> : <ul>{visible[c].map(tile)}</ul>}
        </section>
      ))}
    </div>
  );
}
