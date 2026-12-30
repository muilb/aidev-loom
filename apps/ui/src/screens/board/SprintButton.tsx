// Nút mở hoặc đóng sprint ở sidebar (F17 R8; T-17-21): mỗi project tối đa một sprint mở, nên lúc nào cũng chỉ một trong hai.
import type { BoardSnapshot } from '@aidev/contracts';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CloseSprintDialog } from './CloseSprintDialog.tsx';
import { OpenSprintDialog } from './OpenSprintDialog.tsx';

export function SprintButton({ projectId, board, readOnly }: { projectId: string; board: BoardSnapshot; readOnly: boolean }) {
  const { t } = useTranslation('f17');
  const button = useRef<HTMLButtonElement>(null);
  /** Sprint mà hộp đang đóng; `''` = hộp mở sprint. */
  const [dialog, setDialog] = useState<string | null>(null);
  const open = board.sprints.find((s) => s.state === 'open');
  const close = () => {
    setDialog(null);
    button.current?.focus();
  };
  return (
    <>
      <button ref={button} type="button" className="sh-btn" disabled={readOnly} onClick={() => setDialog(open?.id ?? '')}>
        {t(open ? 'sprint.close' : 'sprint.open')}
      </button>
      {dialog === '' && <OpenSprintDialog projectId={projectId} board={board} onClose={close} />}
      {open && dialog === open.id && <CloseSprintDialog projectId={projectId} board={board} sprint={open} onClose={close} />}
    </>
  );
}
