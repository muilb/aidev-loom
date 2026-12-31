// Gợi ý sprint trong chat (F17 R49, AC-17-61; T-17-90): mục tiêu, thứ tự kèm lý do, thẻ nên tách, điều kiện xong nên thêm, số thẻ bị bỏ. Lọc
// theo bảng đang có ở mỗi lần hiện, nên thẻ vừa rời Backlog cũng bị bỏ.
import { type BoardSnapshot, type Card, checkSuggestion, type Suggestion } from '@aidev/contracts';
import { useId, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { dayKey } from '../../../i18n/day.ts';
import { visibleName } from '../../sessions/common/visibleText.ts';
import { sortSprints } from '../model.ts';
import { toPlanSprint } from '../plan/plan-model.ts';
import { usePlan } from '../plan/usePlan.ts';
import { suggestSprint } from '../sprint-model.ts';
import { useBoard, useBoardEvents, useBoardStatus } from '../useBoard.ts';
import { FillPlan } from './FillPlan.tsx';
import { SuggestedCriteria } from './SuggestedCriteria.tsx';
import './suggest.css';

export interface SuggestionCardProps {
  projectId: string;
  suggestion: Suggestion;
  /** Khối mới nhất của chat. */
  latest: boolean;
}

function Notes({ title, items, codeOf, ordered = false }: { title: string; items: readonly { card: Card; reason: string }[]; codeOf(card: Card): string; ordered?: boolean }) {
  if (items.length === 0) return null;
  const List = ordered ? 'ol' : 'ul';
  return (
    <section className="bd-suggest-part">
      <h4>{title}</h4>
      <List>
        {items.map(({ card, reason }) => (
          <li key={card.id}>
            <strong>{codeOf(card)}</strong> <bdi>{visibleName(card.title)}</bdi>
            <div className="sh-hint"><bdi>{visibleName(reason)}</bdi></div>
          </li>
        ))}
      </List>
    </section>
  );
}

function Checked({ projectId, suggestion, latest, board, online }: SuggestionCardProps & { board: BoardSnapshot; online: boolean }) {
  const { t, i18n } = useTranslation('f17');
  const checked = useMemo(() => checkSuggestion(suggestion, board.cards.map((c) => c.card)), [suggestion, board.cards]);
  const state = usePlan(projectId, () => ({ sprint: toPlanSprint(suggestSprint(sortSprints(board.sprints)[0], dayKey(new Date()))), items: [] }));
  const codeOf = ({ number }: { number: number }) => `${board.project.key}-${number}`;
  const list = new Intl.ListFormat(i18n.language, { type: 'conjunction' });
  const dropped = (reason: 'unknown' | 'not_backlog') => checked.dropped.filter((d) => d.reason === reason).map(codeOf);
  return (
    <>
      <p><bdi>{visibleName(checked.goal)}</bdi></p>
      <Notes ordered title={t('suggest.cards', { count: checked.cards.length })} items={checked.cards} codeOf={codeOf} />
      {checked.cards.length === 0 && <p className="sh-warn-line">{t('suggest.noCards')}</p>}
      <Notes title={t('suggest.split')} items={checked.split} codeOf={codeOf} />
      {(['unknown', 'not_backlog'] as const).map((reason) => {
        const codes = dropped(reason);
        return codes.length > 0 && <p key={reason} className="sh-warn-line">{t(`suggest.dropped.${reason}`, { cards: list.format(codes) })}</p>;
      })}
      <SuggestedCriteria projectId={projectId} items={checked.criteria} codeOf={codeOf} readOnly={!online || !latest || !state.ready || state.locked} editPlan={state.exists ? state.edit : () => undefined} />
      {!online && checked.criteria.length > 0 && <p className="sh-hint">{t('suggest.criteriaOffline')}</p>}
      {latest ? state.ready && <FillPlan projectId={projectId} board={board} suggestion={checked} state={state} /> : <p className="sh-hint">{t('suggest.older')}</p>}
    </>
  );
}

export function SuggestionCard(props: SuggestionCardProps) {
  const { t } = useTranslation('f17');
  const title = useId();
  useBoardEvents();
  const status = useBoardStatus().data;
  const q = useBoard(props.projectId, true);
  const board = q.data?.board;
  return (
    <section className="sh-card bd-suggest" aria-labelledby={title}>
      <h3 id={title}>{t('suggest.title')}</h3>
      {board ? <Checked {...props} board={board} online={status?.connection === 'online'} /> : <p role="status">{q.isPending ? t('common:status.loading') : t('suggest.noBoard')}</p>}
    </section>
  );
}
