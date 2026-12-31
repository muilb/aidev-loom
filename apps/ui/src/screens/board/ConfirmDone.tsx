// "Xác nhận xong" khi kéo thẻ sang cột Xong hay chọn trong "Chuyển sang" (F17 R9, R21, AC-17-41); cùng hộp thoại với nút ở khung thẻ.
import type { BoardCard } from '@aidev/contracts';
import { DoneDialog } from './DoneDialog.tsx';
import { useBoardCommand } from './useBoardCommand.ts';

export interface ConfirmDoneProps {
  projectId: string;
  row: BoardCard;
  code: string;
  onDone(): void;
  onClose(): void;
}

export function ConfirmDone({ projectId, row: { card }, code, onDone, onClose }: ConfirmDoneProps) {
  const review = useBoardCommand('board.card.review', projectId, onDone);
  const send = () => review.run({ projectId, cardId: card.id, expectedRev: card.rev, verdict: 'done', confirmed: true });
  return <DoneDialog card={card} code={code} pending={review.pending} error={review.error} onSubmit={send} onClose={onClose} />;
}
