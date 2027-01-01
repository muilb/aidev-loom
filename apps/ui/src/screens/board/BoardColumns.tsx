// Năm cột của bảng (F17 §5; T-17-19). Kéo thả dùng sự kiện của trình duyệt và gọi cùng hàm với menu "Chuyển sang".
import { CARD_COLUMNS, type BoardCard, type BoardSnapshot } from '@aidev/contracts';
import { useLayoutEffect, useRef, useState, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { BoardCardItem, type CardActions } from './BoardCardItem.tsx';
import { BoardColumn } from './BoardColumn.tsx';
import type { CardLocal } from './card-model.ts';
import { afterIdBefore, columnSteps, soleReviewer, toColumns, type Column, type Steps } from './model.ts';
import { MoveDialogs } from './MoveDialogs.tsx';
import { useCardFeedback } from './useCardFeedback.ts';
import { useHiddenColumns } from './useHiddenColumns.ts';
import { useMoves } from './useMoves.ts';

/** Cột ẩn thu thành dải hẹp, các cột mở chia đều phần còn lại. */
function gridWidths(hidden: ReadonlySet<Column>) {
  const open = CARD_COLUMNS.length - hidden.size;
  return {
    gridTemplateColumns: CARD_COLUMNS.map((c) => (hidden.has(c) ? 'var(--bd-strip)' : 'minmax(var(--bd-col-min), 1fr)')).join(' '),
    minWidth: `calc(${open} * var(--bd-col-min) + ${hidden.size} * var(--bd-strip) + ${CARD_COLUMNS.length - 1} * var(--space-3))`,
  };
}

export interface BoardColumnsProps {
  projectId: string;
  board: BoardSnapshot;
  local: readonly CardLocal[];
  /** Thẻ còn lại sau bộ lọc ở sidebar. */
  shown: readonly BoardCard[];
  /** Sprint đang chọn ở sidebar. */
  sprintId: string | null;
  /** Mình trên trạm. */
  me: string | null;
  /** Mất kết nối: chỉ xem (R24). */
  readOnly: boolean;
  /** Id thẻ đang mở ở khung bên phải. */
  openId: string | null;
  onOpen(cardId: string): void;
}

export function BoardColumns({ projectId, board, local, shown, sprintId, me, readOnly, openId, onOpen }: BoardColumnsProps) {
  const { t } = useTranslation('f17');
  const feedback = useCardFeedback(projectId);
  const moves = useMoves(projectId, board, me, sprintId);
  const { hidden, toggle } = useHiddenColumns(projectId);
  const [dragged, setDragged] = useState<BoardCard | null>(null);
  const all = toColumns(board.cards);
  const visible = toColumns(shown);
  const savingCodes = board.cards.filter((c) => moves.saving.includes(c.card.id)).map(moves.code).join(', ');
  const names = new Map(board.members.map((m) => [m.id, m.name]));
  const locals = new Map(local.map((l) => [l.cardId, l]));

  const drop = (e: DragEvent, column: Column, targetId: string | null) => {
    e.preventDefault();
    e.stopPropagation();
    setDragged(null);
    if (!dragged || dragged.card.id === targetId) return;
    const to = moves.canMove(dragged, column);
    if (dragged.card.state === column) {
      const afterId = afterIdBefore(all[column], dragged.card.id, targetId);
      if (afterId !== undefined) moves.reorder(dragged, afterId);
    } else if (to !== undefined) moves.moveTo(dragged, to);
    else moves.refuse(dragged, column);
  };
  const latest = useRef<CardActions>(null);
  useLayoutEffect(() => {
    latest.current = { open: (row) => (moves.clearNotice(), onOpen(row.card.id)), moveTo: moves.moveTo, reorder: moves.reorder, drag: setDragged, drop: (e, row) => drop(e, row.card.state as Column, row.card.id) };
  });
  const [actions] = useState<CardActions>(() => ({
    open: (row) => latest.current?.open(row),
    moveTo: (row, to) => latest.current?.moveTo(row, to),
    reorder: (row, afterId) => latest.current?.reorder(row, afterId),
    drag: (row) => latest.current?.drag(row),
    drop: (e, row) => latest.current?.drop(e, row),
  }));
  const tile = (row: BoardCard, steps: Steps | undefined) => {
    const { id, assigneeId } = row.card;
    return (
      <BoardCardItem
        key={id}
        row={row}
        code={moves.code(row)}
        assignee={assigneeId === null ? null : (names.get(assigneeId) ?? null)}
        reviewer={soleReviewer(row.card, board.members)}
        local={locals.get(id)}
        feedback={feedback(row.card.prUrl)}
        opened={openId === id}
        saving={moves.saving.includes(id)}
        hasOpenSprint={moves.hasOpenSprint}
        me={me}
        up={steps?.up}
        down={steps?.down}
        readOnly={readOnly}
        actions={actions}
      />
    );
  };
  return (
    <>
      <p role="status" className="sh-hint bd-notice">{moves.notice?.error === false && moves.notice.text}</p>
      <p role="status" className="visually-hidden">{savingCodes !== '' && `${savingCodes} · ${t('plan.saving')}`}</p>
      {moves.notice?.error && <p role="alert" className="sh-error-line">{moves.notice.text}</p>}
      <div ref={moves.root} className="bd-columns" tabIndex={-1}>
        <div className="bd-grid" style={gridWidths(hidden)}>
          {CARD_COLUMNS.map((c) => {
            const steps = hidden.has(c) ? null : columnSteps(all[c], visible[c]);
            return (
              <BoardColumn key={c} column={c} count={visible[c].length} hidden={steps === null} canHide={hidden.size < CARD_COLUMNS.length - 1} onToggle={() => (moves.clearNotice(), toggle(c))} dragging={dragged !== null} onDrop={(e) => drop(e, c, null)}>
                {steps === null ? null : visible[c].length === 0 ? <p className="sh-hint">{t('card.empty')}</p> : <ul>{visible[c].map((row) => tile(row, steps.get(row.card.id)))}</ul>}
              </BoardColumn>
            );
          })}
        </div>
      </div>
      <MoveDialogs projectId={projectId} moves={moves} />
    </>
  );
}
