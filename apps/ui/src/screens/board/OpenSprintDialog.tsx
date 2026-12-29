// Hộp mở sprint (F17 R8; T-17-21).
import type { BoardSnapshot } from '@aidev/contracts';
import { Dialog } from 'radix-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogFrame } from '../../components/DialogFrame.tsx';
import { dayKey } from '../audit/usage-model.ts';
import { sortSprints } from './model.ts';
import { SprintFields } from './SprintFields.tsx';
import { invalidSprint, suggestSprint } from './sprint-model.ts';
import { useSprintCommand } from './useSprintCommand.ts';

export function OpenSprintDialog({ projectId, board, onClose }: { projectId: string; board: BoardSnapshot; onClose(): void }) {
  const { t } = useTranslation('f17');
  const [draft, setDraft] = useState(() => suggestSprint(sortSprints(board.sprints)[0], dayKey(new Date())));
  const { run, pending, error } = useSprintCommand('board.sprint.open', projectId, onClose);
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogFrame
        title={t('sprint.openTitle')}
        description={t('sprint.openHint')}
        cancel={t('sprint.cancel')}
        submit={t('sprint.openSubmit')}
        blocked={pending || invalidSprint(draft).size > 0}
        error={error}
        onSubmit={() => run({ projectId, sprint: draft })}
      >
        <SprintFields value={draft} onChange={setDraft} />
      </DialogFrame>
    </Dialog.Root>
  );
}
