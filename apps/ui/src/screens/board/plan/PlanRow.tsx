// Một thẻ trong kế hoạch (F17 R36, R39; T-17-79): thứ tự, người phụ trách, cỡ, mục còn thiếu theo đúng luật R5. Người và cỡ chỉ đổi trong kế
// hoạch; mục khác thì mở thẻ để điền.
import type { BoardSnapshot, ReadyGap } from '@aidev/contracts';
import { useRef, type DragEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../../sessions/common/visibleText.ts';
import { AssigneeSelect, SizeSelect } from './PlanChoices.tsx';
import type { Assignment, PlanRowData } from './plan-model.ts';
import { PlanMenu, type PlanMenuProps } from './PlanMenu.tsx';

export interface PlanRowProps {
  row: PlanRowData;
  /** Thứ tự, đếm từ 1. */
  at: number;
  code: string;
  members: BoardSnapshot['members'];
  checked: boolean;
  opened: boolean;
  /** Đang kéo một thẻ lên dòng này. */
  over: boolean;
  menu: Omit<PlanMenuProps, 'code'>;
  drag: Record<'onDragStart' | 'onDragEnd' | 'onDragOver' | 'onDrop', (e: DragEvent) => void>;
  onCheck(checked: boolean): void;
  onAssign(patch: Assignment): void;
  /** `editing`: mở thẳng form để điền. */
  onOpen(editing: boolean): void;
  /** Chỗ cho câu báo và nút riêng của dòng, ví dụ thẻ vừa đổi (R38, T-17-80). */
  children?: ReactNode;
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

export function PlanRow({ row: { item, card, state }, at, code, members, checked, opened, over, menu, drag, onCheck, onAssign, onOpen, children }: PlanRowProps) {
  const { t } = useTranslation('f17');
  const line = useRef<HTMLLIElement>(null);
  const fill = (gap: ReadyGap) => {
    if (gap === 'assignee') line.current?.querySelector<HTMLElement>('.bd-plan-who')?.focus();
    else if (gap === 'size' || gap === 'size_too_large') line.current?.querySelector<HTMLElement>('.bd-plan-size')?.focus();
    else onOpen(true);
  };
  return (
    <li ref={line} className="sh-card bd-card bd-plan-card" data-card={item.cardId} data-over={over || undefined} draggable {...drag}>
      <input type="checkbox" aria-label={t('plan.select', { card: code })} checked={checked} onChange={(e) => onCheck(e.target.checked)} />
      <div>
        <div className="bd-card-head">
          <div>
            <span className="sh-hint">
              {at}. {code}
            </span>{' '}
            {card && (
              <button type="button" className="bd-card-title" aria-expanded={opened} onClick={() => onOpen(false)}>
                <bdi>{visibleName(card.title)}</bdi>
              </button>
            )}
          </div>
          <PlanMenu {...menu} code={code} />
        </div>
        {state.state === 'gone' ? (
          <p className="sh-warn-line">{t('plan.gone')}</p>
        ) : (
          <>
            <div className="bd-plan-set">
              <AssigneeSelect className="bd-plan-who" label={t('plan.assigneeOf', { card: code })} members={members} value={item.assigneeId} onChange={(assigneeId) => onAssign({ assigneeId })} />
              <SizeSelect className="bd-plan-size" label={t('plan.sizeOf', { card: code })} value={item.size} onChange={(size) => onAssign({ size })} />
            </div>
            <Gaps gaps={state.gaps} code={code} onFill={fill} />
          </>
        )}
        {children}
      </div>
    </li>
  );
}
