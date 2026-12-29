// Năm cột của bảng (F17 §5; T-17-19). Kéo thả dùng sự kiện của trình duyệt và gọi cùng hàm với menu "Chuyển sang".
import { CARD_COLUMNS, type BoardCard, type BoardSnapshot } from '@aidev/contracts';
import { useState, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../sessions/common/visibleText.ts';
import { CancelCardDialog } from './CancelCardDialog.tsx';
import { CardTile, type CardLocal } from './CardTile.tsx';
import { afterIdBefore, moveTargets, soleReviewer, stepAfterId, toColumns, type Column } from './model.ts';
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
  /** Id thẻ đang mở ở khung bên phải. */
  openId: string | null;
  onOpen(cardId: string): void;
}

export function BoardColumns({ projectId, board, local, shown, readOnly, openId, onOpen }: BoardColumnsProps) {
  const { t } = useTranslation('f17');
  const moves = useMoves(projectId, board);
  const [dragged, setDragged] = useState<BoardCard | null>(null);
  const all = toColumns(board.cards);
  const visible = toColumns(shown);
  const names = new Map(board.members.map((m) => [m.id, m.name]));
  const locals = new Map(local.map((l) => [l.cardId, l]));

  const drop = (e: DragEvent, column: Column, targetId: string | null) => {
    e.preventDefault();
    e.stopPropagation();
    setDragged(null);
    if (!dragged || dragged.card.id === targetId) return;
    if (dragged.card.state === column) {
      const afterId = afterIdBefore(all[column], dragged.card.id, targetId);
      if (afterId !== undefined) moves.reorder(dragged, afterId);
    } else if (moveTargets(dragged.card, moves.hasOpenSprint).some((m) => m.to === column && m.result.ok)) moves.moveTo(dragged, 'ready');
    else moves.refuse(dragged, column);
  };
  const tile = (row: BoardCard, column: Column) => {
    const { id, assigneeId } = row.card;
    const step = (dir: 'up' | 'down') => stepAfterId(all[column], visible[column], id, dir);
    return (
      <CardTile
        key={id}
        row={row}
        code={moves.code(row)}
        assignee={assigneeId === null ? null : (names.get(assigneeId) ?? null)}
        reviewer={soleReviewer(row.card, board.members)}
        local={locals.get(id)}
        opened={openId === id}
        onOpen={() => onOpen(id)}
        menu={
          <MoveMenu
            card={row.card}
            code={moves.code(row)}
            hasOpenSprint={moves.hasOpenSprint}
            steps={{ up: step('up'), down: step('down') }}
            disabled={readOnly}
            onMove={(to) => moves.moveTo(row, to)}
            onReorder={(afterId) => moves.reorder(row, afterId)}
          />
        }
        {...(readOnly ? {} : { drag: { onDragStart: (e: DragEvent) => ((e.dataTransfer.effectAllowed = 'move'), setDragged(row)), onDragEnd: () => setDragged(null), onDrop: (e: DragEvent) => drop(e, column, id) } })}
      />
    );
  };
  return (
    <>
      <p role="status" className="sh-hint bd-notice">{moves.notice?.error === false && moves.notice.text}</p>
      {moves.notice?.error && <p role="alert" className="sh-error-line">{moves.notice.text}</p>}
      <div ref={moves.root} className="bd-columns" tabIndex={-1}>
        {CARD_COLUMNS.map((c) => (
          <section key={c} aria-labelledby={`bd-col-${c}`} onDragOver={(e) => dragged && e.preventDefault()} onDrop={(e) => drop(e, c, null)}>
            <h2 id={`bd-col-${c}`}>
              {t(`column.${c}`)} <span className="sh-hint">{visible[c].length}</span>
            </h2>
            {visible[c].length === 0 ? <p className="sh-hint">{t('card.empty')}</p> : <ul>{visible[c].map((row) => tile(row, c))}</ul>}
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
