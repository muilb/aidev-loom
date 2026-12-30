// Chọn chỗ cho từng thẻ chưa xong khi đóng sprint (F17 R8), dùng ở hộp đóng sprint và ở hộp đưa kế hoạch đi (R40).
import type { BoardSnapshot, Card } from '@aidev/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../sessions/common/visibleText.ts';
import { canGoBack, placeCards, unfinishedCards } from './sprint-model.ts';

function CardPlace({ card, code, back, onChange }: { card: Card; code: string; back: boolean; onChange(back: boolean): void }) {
  const { t } = useTranslation('f17');
  return (
    <li>
      <span>
        {code} <bdi>{visibleName(card.title)}</bdi> <span className="sh-hint">{t(`column.${card.state}`)}</span>
      </span>
      {canGoBack(card) ? (
        <select className="sh-input" aria-label={t('sprint.placeOf', { card: code })} value={back ? 'backlog' : 'next'} onChange={(e) => onChange(e.target.value === 'backlog')}>
          <option value="next">{t('sprint.toNext')}</option>
          <option value="backlog">{t('sprint.toBacklog')}</option>
        </select>
      ) : (
        <span>{t('sprint.toNext')}</span>
      )}
    </li>
  );
}

export function useSprintPlaces(board: BoardSnapshot, sprintId: string) {
  const { t } = useTranslation('f17');
  /** Các thẻ người dùng chọn đưa về Backlog. */
  const [back, setBack] = useState<ReadonlySet<string>>(new Set());
  const cards = unfinishedCards(board.cards, sprintId);
  const place = (id: string, toBacklog: boolean) =>
    setBack((old) => {
      const now = new Set(old);
      if (toBacklog) now.add(id);
      else now.delete(id);
      return now;
    });
  return {
    cards,
    places: placeCards(cards, back),
    list: (
      <>
        {cards.length > 0 && (
          <ul className="bd-places" aria-label={t('sprint.unfinished')}>
            {cards.map((c) => (
              <CardPlace key={c.id} card={c} code={`${board.project.key}-${c.number}`} back={back.has(c.id)} onChange={(b) => place(c.id, b)} />
            ))}
          </ul>
        )}
        {cards.some((c) => !canGoBack(c)) && <p className="sh-hint">{t('sprint.startedHint')}</p>}
      </>
    ),
  };
}
