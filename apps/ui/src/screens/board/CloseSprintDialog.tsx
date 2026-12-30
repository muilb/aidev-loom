// Hộp đóng sprint (F17 R8, AC-17-25; T-17-21): từng thẻ chưa xong phải có chỗ đi; có thẻ sang sprint sau thì mở luôn sprint đó.
import type { BoardSnapshot, Sprint } from '@aidev/contracts';
import { Dialog } from 'radix-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogFrame } from '../../components/DialogFrame.tsx';
import { visibleName } from '../sessions/common/visibleText.ts';
import { dayKey } from '../../i18n/day.ts';
import { SprintFields } from './SprintFields.tsx';
import { invalidSprint, suggestSprint } from './sprint-model.ts';
import { useSprintPlaces } from './SprintPlaces.tsx';
import { useBoardCommand } from './useBoardCommand.ts';

export function CloseSprintDialog({ projectId, board, sprint, onClose }: { projectId: string; board: BoardSnapshot; sprint: Sprint; onClose(): void }) {
  const { t } = useTranslation('f17');
  const [wantNext, setWantNext] = useState(false);
  const [draft, setDraft] = useState(() => suggestSprint(sprint, dayKey(new Date())));
  const { run, pending, error } = useBoardCommand('board.sprint.close', projectId, onClose);
  const { cards, places, list } = useSprintPlaces(board, sprint.id);
  const mustOpen = places.toNext.length > 0;
  const next = mustOpen || wantNext ? draft : null;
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
        {list}
        <label>
          <input type="checkbox" checked={next !== null} disabled={mustOpen} onChange={(e) => setWantNext(e.target.checked)} /> {t('sprint.openNext')}
        </label>
        {next && <SprintFields value={draft} onChange={setDraft} />}
      </DialogFrame>
    </Dialog.Root>
  );
}
