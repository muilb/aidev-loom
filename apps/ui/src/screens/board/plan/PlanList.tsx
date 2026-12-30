// Các thẻ trong kế hoạch, theo thứ tự đưa đi (F17 R36; T-17-79): gán nhiều thẻ một lần, xếp thứ tự bằng kéo thả hoặc menu.
import type { BoardSnapshot } from '@aidev/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { stepsIn } from '../model.ts';
import { AssignBar } from './AssignBar.tsx';
import type { PlanRowData } from './plan-model.ts';
import { PlanRow, type RowActions } from './PlanRow.tsx';
import { SelectAll } from './SelectAll.tsx';
import { useDropTarget } from './useDropTarget.ts';
import type { PlanEdits } from './usePlanEdits.ts';
import type { PlanNotes } from './usePlanNotes.tsx';
import { useSelection } from './useSelection.ts';
import { useStableActions } from './useStableActions.ts';

export interface PlanListProps {
  rows: readonly PlanRowData[];
  codeOf(cardId: string): string;
  members: BoardSnapshot['members'];
  openId: string | null;
  edits: PlanEdits;
  onOpen(cardId: string, editing?: boolean): void;
  notes: Pick<PlanNotes, 'half' | 'view' | 'remove'>;
}

export function PlanList({ rows, codeOf, members, openId, edits, onOpen, notes }: PlanListProps) {
  const { t } = useTranslation('f17');
  const id = useId();
  const ids = rows.map((r) => r.item.cardId);
  const selection = useSelection(ids);
  const steps = stepsIn(ids);
  const { over, dragging, hover, drop, leave } = useDropTarget(edits);
  const act = useStableActions<RowActions>({
    check: selection.toggle,
    assign: (cardId, patch) => edits.assign([cardId], patch),
    open: onOpen,
    view: notes.view,
    reorder: edits.move,
    remove: (cardId) => notes.remove([cardId]),
    dragStart: (e, cardId) => {
      e.dataTransfer.effectAllowed = 'move';
      edits.drag(cardId);
    },
    dragEnd: () => edits.drag(null),
    dragOver: hover,
    drop,
  });
  return (
    <section
      ref={edits.list}
      className="bd-column"
      aria-labelledby={`${id}-title`}
      data-over={(dragging && over === '') || undefined}
      onDragOver={(e) => hover(e, '')}
      onDragLeave={leave}
      onDrop={(e) => drop(e, null)}
    >
      <h3 id={`${id}-title`} tabIndex={-1}>
        {t('plan.planned', { count: rows.length })}
      </h3>
      <div className="bd-plan-bar">
        <SelectAll selection={selection} total={rows.length} />
        <AssignBar
          count={selection.chosen.length}
          members={members}
          onAssign={(patch) => (edits.assign(selection.chosen, patch), selection.setAll(false))}
          onRemove={() => notes.remove(selection.chosen)}
        />
      </div>
      {rows.length === 0 && <p className="sh-hint">{t('plan.empty')}</p>}
      <ol>
        {rows.map((row, i) => {
          const { cardId } = row.item;
          return (
            <PlanRow
              key={cardId}
              row={row}
              at={i + 1}
              code={codeOf(cardId)}
              members={members}
              checked={selection.has(cardId)}
              opened={openId === cardId}
              over={dragging && over === cardId}
              half={notes.half.has(cardId)}
              up={steps.get(cardId)?.up}
              down={steps.get(cardId)?.down}
              lastId={ids.at(-1) ?? null}
              act={act}
            />
          );
        })}
      </ol>
    </section>
  );
}
