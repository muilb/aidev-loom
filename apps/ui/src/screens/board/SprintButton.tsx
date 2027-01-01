// Nút mở hoặc đóng sprint ở sidebar (F17 R8; T-17-21): mỗi project tối đa một sprint mở, nên lúc nào cũng chỉ một trong hai.
import type { BoardSnapshot } from '@aidev/contracts';
import { useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { OpenSprintDialog } from './OpenSprintDialog.tsx';

export function SprintButton({ projectId, board, readOnly, button, onCloseSprint }: { projectId: string; board: BoardSnapshot; readOnly: boolean; button: RefObject<HTMLButtonElement | null>; onCloseSprint(sprintId: string): void }) {
  const { t } = useTranslation('f17');
  const [opening, setOpening] = useState(false);
  const open = board.sprints.find((s) => s.state === 'open');
  const close = () => {
    setOpening(false);
    button.current?.focus();
  };
  return (
    <>
      <button ref={button} type="button" className="sh-btn" disabled={readOnly} onClick={() => (open ? onCloseSprint(open.id) : setOpening(true))}>
        {t(open ? 'sprint.close' : 'sprint.open')}
      </button>
      {opening && <OpenSprintDialog projectId={projectId} board={board} onClose={close} />}
    </>
  );
}
