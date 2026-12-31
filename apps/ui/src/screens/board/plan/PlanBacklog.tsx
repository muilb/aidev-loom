// Backlog bên trái màn Lập sprint (F17 R36; T-17-79): chọn nhiều thẻ rồi thêm một lần, hoặc kéo từng thẻ sang. `memo`: Backlog có thể dài, gõ
// tên sprint không vẽ lại phần này.
import { PLAN_MAX, type BoardSnapshot, type Card } from '@aidev/contracts';
import { memo, useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../../sessions/common/visibleText.ts';
import { SelectAll } from './SelectAll.tsx';
import { useSelection } from './useSelection.ts';

export interface PlanBacklogProps {
  /** Thẻ Backlog chưa vào kế hoạch. */
  cards: readonly Card[];
  projectKey: string;
  members: BoardSnapshot['members'];
  /** Số thẻ còn thêm được (R36). */
  room: number;
  openId: string | null;
  onAdd(cards: readonly Card[]): void;
  onOpen(cardId: string): void;
  onDrag(card: Card | null): void;
}

export const PlanBacklog = memo(function PlanBacklog({ cards, projectKey, members, room, openId, onAdd, onOpen, onDrag }: PlanBacklogProps) {
  const { t } = useTranslation('f17');
  const selection = useSelection(cards.map((c) => c.id));
  const title = useRef<HTMLHeadingElement>(null);
  const id = useId();
  const count = selection.chosen.length;
  const tooMany = count > room;
  const names = new Map(members.map((m) => [m.id, m.name]));
  const facts = ({ size, assigneeId }: Card) =>
    [size && t('card.size', { size }), assigneeId === null ? t('card.noAssignee') : t('card.assignee', { name: visibleName(names.get(assigneeId) ?? t('log.formerMember')) })].filter(Boolean).join(' · ');
  const add = () => {
    // Thêm xong thì nút tắt, nên focus về tiêu đề để đi tiếp trong danh sách (NFR-09).
    title.current?.focus();
    onAdd(cards.filter((c) => selection.has(c.id)));
    selection.setAll(false);
  };
  return (
    <section className="bd-column" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`} ref={title} tabIndex={-1}>
        {t('plan.backlog', { count: cards.length })}
      </h3>
      <div className="bd-plan-bar">
        <SelectAll selection={selection} total={cards.length} />
        <button type="button" className="sh-btn" disabled={count === 0 || tooMany} aria-describedby={tooMany ? `${id}-max` : undefined} onClick={add}>
          {t('plan.add', { count })}
        </button>
      </div>
      <p id={`${id}-max`} role="status" className="sh-warn-line">{tooMany && t('plan.tooMany', { max: PLAN_MAX, room, count })}</p>
      {cards.length === 0 && <p className="sh-hint">{t('plan.backlogEmpty')}</p>}
      <ul>
        {cards.map((c) => {
          const code = `${projectKey}-${c.number}`;
          return (
            <li key={c.id} className="sh-card bd-card bd-plan-card" data-card={c.id} draggable onDragStart={(e) => ((e.dataTransfer.effectAllowed = 'move'), onDrag(c))} onDragEnd={() => onDrag(null)}>
              <input type="checkbox" aria-label={t('plan.select', { card: code })} checked={selection.has(c.id)} onChange={(e) => selection.toggle(c.id, e.target.checked)} />
              <div>
                <span className="sh-hint">{code}</span>{' '}
                <button type="button" className="bd-card-title" aria-expanded={openId === c.id} onClick={() => onOpen(c.id)}>
                  <bdi>{visibleName(c.title)}</bdi>
                </button>
                <div className="sh-hint">{facts(c)}</div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
});
