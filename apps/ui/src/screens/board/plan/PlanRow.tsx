// Một thẻ trong kế hoạch (F17 R36, R39; T-17-79): thứ tự, người phụ trách, cỡ, mục còn thiếu theo đúng luật R5. Người và cỡ chỉ đổi trong kế
// hoạch; mục khác thì mở thẻ để điền.
import type { BoardSnapshot, ReadyGap } from '@aidev/contracts';
import { memo, useRef, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../../sessions/common/visibleText.ts';
import type { Steps } from '../model.ts';
import { AssigneeSelect, SizeSelect } from './PlanChoices.tsx';
import type { Assignment, PlanRowData } from './plan-model.ts';
import { PlanMenu } from './PlanMenu.tsx';
import { PlanRowNote } from './PlanRowNote.tsx';

/** Giữ nguyên qua các lần vẽ (`useStableActions`), nên mỗi hàm nhận id thẻ. */
export type RowActions = {
  check(cardId: string, checked: boolean): void;
  assign(cardId: string, patch: Assignment): void;
  /** `editing`: mở thẳng form để điền. */
  open(cardId: string, editing: boolean): void;
  /** Xem bản mới của thẻ vừa đổi (R38). */
  view(cardId: string): void;
  reorder(cardId: string, afterId: string | null): void;
  remove(cardId: string): void;
  dragStart(e: DragEvent, cardId: string): void;
  dragEnd(): void;
  dragOver(e: DragEvent, cardId: string): void;
  drop(e: DragEvent, cardId: string): void;
};

export interface PlanRowProps extends Steps {
  row: PlanRowData;
  /** Thứ tự, đếm từ 1. */
  at: number;
  code: string;
  members: BoardSnapshot['members'];
  checked: boolean;
  opened: boolean;
  /** Đang kéo một thẻ lên dòng này. */
  over: boolean;
  /** Đã có người và cỡ mới mà chưa sang "Sẵn sàng" (R41). */
  half: boolean;
  lastId: string | null;
  act: RowActions;
}

function Gaps({ gaps, code, onFill }: { gaps: readonly ReadyGap[]; code: string; onFill(gap: ReadyGap): void }) {
  const { t } = useTranslation('f17');
  if (gaps.length === 0) return null;
  return (
    <div className="bd-plan-gaps">
      <span className="sh-warn-line">{t('plan.missing')}</span>
      {gaps.map((gap) => (
        <button key={gap} type="button" className="sh-btn" aria-label={t('plan.fill', { card: code, gap: t(`gap.${gap}`) })} onClick={() => onFill(gap)}>
          {t(`gap.${gap}`)}
        </button>
      ))}
    </div>
  );
}

function Row({ row, at, code, members, checked, opened, over, half, up, down, lastId, act }: PlanRowProps) {
  const { item, card, state } = row;
  const { cardId } = item;
  const { t } = useTranslation('f17');
  const line = useRef<HTMLLIElement>(null);
  const fill = (gap: ReadyGap) => {
    if (gap === 'assignee') line.current?.querySelector<HTMLElement>('.bd-plan-who')?.focus();
    else if (gap === 'size' || gap === 'size_too_large') line.current?.querySelector<HTMLElement>('.bd-plan-size')?.focus();
    else act.open(cardId, true);
  };
  return (
    <li ref={line} className="sh-card bd-card bd-plan-card" data-card={cardId} data-over={over || undefined} draggable onDragStart={(e) => act.dragStart(e, cardId)} onDragEnd={act.dragEnd} onDragOver={(e) => act.dragOver(e, cardId)} onDrop={(e) => act.drop(e, cardId)}>
      <input type="checkbox" aria-label={t('plan.select', { card: code })} checked={checked} onChange={(e) => act.check(cardId, e.target.checked)} />
      <div>
        <div className="bd-card-head">
          <div>
            <span className="sh-hint">
              {at}. {code}
            </span>{' '}
            {card && (
              <button type="button" className="bd-card-title" aria-expanded={opened} onClick={() => act.open(cardId, false)}>
                <bdi>{visibleName(card.title)}</bdi>
              </button>
            )}
          </div>
          <PlanMenu code={code} steps={{ up, down }} lastId={lastId} onReorder={(afterId) => act.reorder(cardId, afterId)} onRemove={() => act.remove(cardId)} />
        </div>
        {state.state === 'gone' ? (
          <p className="sh-warn-line">{t('plan.gone')}</p>
        ) : (
          <>
            <div className="bd-plan-set">
              <AssigneeSelect className="bd-plan-who" label={t('plan.assigneeOf', { card: code })} members={members} value={item.assigneeId} onChange={(assigneeId) => act.assign(cardId, { assigneeId })} />
              <SizeSelect className="bd-plan-size" label={t('plan.sizeOf', { card: code })} value={item.size} onChange={(size) => act.assign(cardId, { size })} />
            </div>
            <Gaps gaps={state.gaps} code={code} onFill={fill} />
          </>
        )}
        <PlanRowNote row={row} code={code} half={half} onView={() => act.view(cardId)} />
      </div>
    </li>
  );
}

const shown = ({ item, card, state, unanswered }: PlanRowData) => [item, card, state.state, unanswered, ...(state.state === 'gone' ? [] : state.gaps)];
const sameList = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((v, i) => v === b[i]);
/** Bảng đổi thì mọi `row` được dựng lại, nên so nội dung: dòng không đổi thì không vẽ lại. */
export const PlanRow = memo(Row, ({ row: a, ...rest }, { row: b, ...next }) => sameList(Object.values(rest), Object.values(next)) && sameList(shown(a), shown(b)));
