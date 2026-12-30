// Hai hộp hỏi trước khi chuyển thẻ trên bảng: huỷ việc (R9) và xác nhận xong (R21).
import { visibleName } from '../sessions/common/visibleText.ts';
import { CancelCardDialog } from './CancelCardDialog.tsx';
import { ConfirmDone } from './ConfirmDone.tsx';
import type { useMoves } from './useMoves.ts';

export function MoveDialogs({ projectId, moves }: { projectId: string; moves: ReturnType<typeof useMoves> }) {
  const { cancelling, finishing, code } = moves;
  return (
    <>
      {finishing && <ConfirmDone key={finishing.card.id} projectId={projectId} row={finishing} code={code(finishing)} onDone={() => moves.finished(finishing)} onClose={moves.closeFinish} />}
      {cancelling && <CancelCardDialog code={code(cancelling)} title={visibleName(cancelling.card.title)} onClose={moves.closeCancel} onConfirm={() => moves.confirmCancel(cancelling)} />}
    </>
  );
}
