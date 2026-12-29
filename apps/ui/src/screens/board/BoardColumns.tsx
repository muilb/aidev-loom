// Năm cột của bảng (F17 §5; T-17-19). Kéo thả dùng sự kiện của trình duyệt và gọi cùng hàm với menu "Chuyển sang".
import { CARD_COLUMNS, type BoardCard, type BoardSnapshot } from '@aidev/contracts';
import { useLayoutEffect, useRef, useState, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../sessions/common/visibleText.ts';
import { BoardCardItem, type CardActions } from './BoardCardItem.tsx';
import { CancelCardDialog } from './CancelCardDialog.tsx';
import type { CardLocal } from './card-model.ts';
import { afterIdBefore, moveTargets, soleReviewer, stepAfterId, toColumns, type Column } from './model.ts';
import { useMoves } from './useMoves.ts';

/** Cùng một nút ở cả hai trạng thái, nên ẩn hay hiện cột thì tiêu điểm vẫn ở nút. Cột cuối cùng còn mở thì không ẩn được. */
function FoldButton({ name, folded, last, onToggle }: { name: string; folded: boolean; last: boolean; onToggle(): void }) {
  const { t } = useTranslation('f17');
  const label = t(folded ? 'fold.show' : 'fold.hide', { name });
  return (
    <button type="button" className="bd-fold" aria-expanded={!folded} aria-label={label} title={label} disabled={!folded && last} onClick={onToggle}>
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d={folded ? 'M4 4l4 4-4 4M9 4l4 4-4 4' : 'M12 4L8 8l4 4M7 4L3 8l4 4'} />
      </svg>
    </button>
  );
}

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
  const [folded, setFolded] = useState<ReadonlySet<Column>>(new Set());
  const toggle = (c: Column) => setFolded((now) => (now.has(c) ? new Set([...now].filter((x) => x !== c)) : new Set([...now, c])));
  const openCount = CARD_COLUMNS.length - folded.size;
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
  const latest = useRef<CardActions>(null);
  useLayoutEffect(() => {
    latest.current = { open: (row) => onOpen(row.card.id), moveTo: moves.moveTo, reorder: moves.reorder, drag: setDragged, drop: (e, row) => drop(e, row.card.state as Column, row.card.id) };
  });
  const [actions] = useState<CardActions>(() => ({
    open: (row) => latest.current?.open(row),
    moveTo: (row, to) => latest.current?.moveTo(row, to),
    reorder: (row, afterId) => latest.current?.reorder(row, afterId),
    drag: (row) => latest.current?.drag(row),
    drop: (e, row) => latest.current?.drop(e, row),
  }));
  const tile = (row: BoardCard, column: Column) => {
    const { id, assigneeId } = row.card;
    const step = (dir: 'up' | 'down') => stepAfterId(all[column], visible[column], id, dir);
    return (
      <BoardCardItem
        key={id}
        row={row}
        code={moves.code(row)}
        assignee={assigneeId === null ? null : (names.get(assigneeId) ?? null)}
        reviewer={soleReviewer(row.card, board.members)}
        local={locals.get(id)}
        opened={openId === id}
        hasOpenSprint={moves.hasOpenSprint}
        up={step('up')}
        down={step('down')}
        readOnly={readOnly}
        actions={actions}
      />
    );
  };
  return (
    <>
      <p role="status" className="sh-hint bd-notice">{moves.notice?.error === false && moves.notice.text}</p>
      {moves.notice?.error && <p role="alert" className="sh-error-line">{moves.notice.text}</p>}
      <div ref={moves.root} className="bd-columns" tabIndex={-1}>
        <div
          className="bd-grid"
          style={{
            gridTemplateColumns: CARD_COLUMNS.map((c) => (folded.has(c) ? 'var(--bd-strip)' : 'minmax(var(--bd-col-min), 1fr)')).join(' '),
            minWidth: `calc(${openCount} * var(--bd-col-min) + ${folded.size} * var(--bd-strip) + ${CARD_COLUMNS.length - 1} * var(--space-3))`,
          }}
        >
          {CARD_COLUMNS.map((c) => (
            <section key={c} className={folded.has(c) ? 'bd-column bd-column-folded' : 'bd-column'} aria-labelledby={`bd-col-${c}`} onDragOver={(e) => dragged && e.preventDefault()} onDrop={(e) => drop(e, c, null)}>
              <div className="bd-column-head">
                <h2 id={`bd-col-${c}`}>
                  {t(`column.${c}`)} <span className="sh-hint">{visible[c].length}</span>
                </h2>
                <FoldButton name={t(`column.${c}`)} folded={folded.has(c)} last={openCount === 1} onToggle={() => toggle(c)} />
              </div>
              {folded.has(c) ? null : visible[c].length === 0 ? <p className="sh-hint">{t('card.empty')}</p> : <ul>{visible[c].map((row) => tile(row, c))}</ul>}
            </section>
          ))}
        </div>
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
