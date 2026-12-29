// Hộp đóng sprint (F17 R8, AC-17-25; T-17-21): từng thẻ chưa xong phải có chỗ đi; có thẻ sang sprint sau thì mở luôn sprint đó.
import type { BoardSnapshot, Card, Sprint } from '@aidev/contracts';
import { Dialog } from 'radix-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogFrame } from '../../components/DialogFrame.tsx';
import { visibleName } from '../sessions/common/visibleText.ts';
import { dayKey } from '../audit/usage-model.ts';
import { SprintFields } from './SprintFields.tsx';
import { canGoBack, invalidSprint, placeCards, suggestSprint, unfinishedCards } from './sprint-model.ts';
import { useSprintCommand } from './useSprintCommand.ts';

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

export function CloseSprintDialog({ projectId, board, sprint, onClose }: { projectId: string; board: BoardSnapshot; sprint: Sprint; onClose(): void }) {
  const { t } = useTranslation('f17');
  const [back, setBack] = useState<ReadonlySet<string>>(new Set());
  const [wantNext, setWantNext] = useState(false);
  const [draft, setDraft] = useState(() => suggestSprint(sprint, dayKey(new Date())));
  const { run, pending, error } = useSprintCommand('board.sprint.close', projectId, onClose);
  const cards = unfinishedCards(board.cards, sprint.id);
  const places = placeCards(cards, back);
  const mustOpen = places.toNext.length > 0;
  const next = mustOpen || wantNext ? draft : null;
  const place = (id: string, toBacklog: boolean) =>
    setBack((old) => {
      const now = new Set(old);
      if (toBacklog) now.add(id);
      else now.delete(id);
      return now;
    });
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogFrame
        title={t('sprint.closeTitle', { name: visibleName(sprint.name) })}
        description={t(cards.length > 0 ? 'sprint.closeHint' : 'sprint.closeEmpty')}
        cancel={t('sprint.cancel')}
        submit={t(next ? 'sprint.closeAndOpen' : 'sprint.closeSubmit')}
        blocked={pending || (next !== null && invalidSprint(next).size > 0)}
        error={error}
        onSubmit={() => run({ projectId, sprintId: sprint.id, next, ...places })}
      >
        {cards.length > 0 && (
          <ul className="bd-places" aria-label={t('sprint.unfinished')}>
            {cards.map((c) => (
              <CardPlace key={c.id} card={c} code={`${board.project.key}-${c.number}`} back={back.has(c.id)} onChange={(b) => place(c.id, b)} />
            ))}
          </ul>
        )}
        {cards.some((c) => !canGoBack(c)) && <p className="sh-hint">{t('sprint.startedHint')}</p>}
        <label>
          <input type="checkbox" checked={next !== null} disabled={mustOpen} onChange={(e) => setWantNext(e.target.checked)} /> {t('sprint.openNext')}
        </label>
        {next && <SprintFields value={draft} onChange={setDraft} />}
      </DialogFrame>
    </Dialog.Root>
  );
}
