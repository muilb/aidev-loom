// Các thẻ trong kế hoạch, theo thứ tự đưa đi (F17 R36; T-17-79): gán nhiều thẻ một lần, xếp thứ tự bằng kéo thả hoặc menu.
import type { BoardSnapshot } from '@aidev/contracts';
import { useId, useState, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { stepsIn } from '../model.ts';
import { AssignBar } from './AssignBar.tsx';
import type { PlanRowData } from './plan-model.ts';
import { PlanRow } from './PlanRow.tsx';
import { SelectAll } from './SelectAll.tsx';
import type { PlanEdits } from './usePlanEdits.ts';
import { useSelection } from './useSelection.ts';

export interface PlanListProps {
  rows: readonly PlanRowData[];
  codeOf(cardId: string): string;
  members: BoardSnapshot['members'];
  openId: string | null;
  edits: PlanEdits;
  onOpen(cardId: string, editing?: boolean): void;
}

export function PlanList({ rows, codeOf, members, openId, edits, onOpen }: PlanListProps) {
  const { t } = useTranslation('f17');
  const id = useId();
  const ids = rows.map((r) => r.item.cardId);
  const selection = useSelection(ids);
  const steps = stepsIn(ids);
  /** Dòng đang có thẻ kéo ở trên; `''` = chỗ trống cuối danh sách. */
  const [over, setOver] = useState<string | null>(null);
  const dragging = edits.dragged !== null;
  const hover = (e: DragEvent, target: string) => {
    if (!dragging) return;
    e.preventDefault();
    e.stopPropagation();
    setOver(target);
  };
  const drop = (e: DragEvent, target: string | null) => {
    if (!dragging) return;
    e.preventDefault();
    e.stopPropagation();
    setOver(null);
    edits.drop(target);
  };
  return (
    <section
      ref={edits.list}
      className="bd-column"
      aria-labelledby={`${id}-title`}
      data-over={(dragging && over === '') || undefined}
      onDragOver={(e) => hover(e, '')}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(null)}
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
          onRemove={() => edits.remove(selection.chosen)}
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
              menu={{ steps: steps.get(cardId) ?? { up: undefined, down: undefined }, lastId: ids.at(-1) ?? null, onReorder: (afterId) => edits.move(cardId, afterId), onRemove: () => edits.remove([cardId]) }}
              drag={{ onDragStart: (e) => ((e.dataTransfer.effectAllowed = 'move'), edits.drag(cardId)), onDragEnd: () => edits.drag(null), onDragOver: (e) => hover(e, cardId), onDrop: (e) => drop(e, cardId) }}
              onCheck={(on) => selection.toggle(cardId, on)}
              onAssign={(patch) => edits.assignOne(cardId, patch)}
              onOpen={(editing) => onOpen(cardId, editing)}
            />
          );
        })}
      </ol>
    </section>
  );
}
