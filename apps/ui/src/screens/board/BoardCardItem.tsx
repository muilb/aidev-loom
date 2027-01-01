// Thẻ trên bảng kèm menu và kéo thả (T-17-28). `memo`: máy khác báo tiến độ một thẻ thì chỉ thẻ đó vẽ lại, nên mọi giá trị đưa vào
// phải giữ nguyên khi dữ liệu của thẻ không đổi.
import type { BoardCard } from '@aidev/contracts';
import { memo, type DragEvent } from 'react';
import type { CardLocal } from './card-model.ts';
import { CardTile } from './CardTile.tsx';
import type { MoveTarget } from './model.ts';
import { MoveMenu } from './MoveMenu.tsx';
import type { CardFeedback } from './useCardFeedback.ts';

/** Giữ nguyên suốt đời của bảng; bên trong luôn gọi bản mới nhất. */
export interface CardActions {
  open(row: BoardCard): void;
  moveTo(row: BoardCard, to: MoveTarget): void;
  reorder(row: BoardCard, afterId: string | null): void;
  drag(row: BoardCard | null): void;
  drop(e: DragEvent, row: BoardCard): void;
}

export interface BoardCardItemProps {
  row: BoardCard;
  code: string;
  assignee: string | null;
  reviewer: string | null;
  local: CardLocal | undefined;
  feedback: CardFeedback | undefined;
  opened: boolean;
  /** Lệnh chuyển thẻ này chưa xong. */
  saving: boolean;
  hasOpenSprint: boolean;
  /** Mình trên trạm. */
  me: string | null;
  up: string | null | undefined;
  down: string | null | undefined;
  readOnly: boolean;
  actions: CardActions;
}

export const BoardCardItem = memo(function BoardCardItem({ row, code, hasOpenSprint, me, up, down, readOnly, actions, ...shown }: BoardCardItemProps) {
  const drag = {
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.effectAllowed = 'move';
      actions.drag(row);
    },
    onDragEnd: () => actions.drag(null),
    onDrop: (e: DragEvent) => actions.drop(e, row),
  };
  return (
    <CardTile
      {...shown}
      row={row}
      code={code}
      onOpen={() => actions.open(row)}
      menu={
        <MoveMenu
          card={row.card}
          code={code}
          hasOpenSprint={hasOpenSprint}
          me={me}
          steps={{ up, down }}
          disabled={readOnly}
          locked={shown.saving}
          onMove={(to) => actions.moveTo(row, to)}
          onReorder={(afterId) => actions.reorder(row, afterId)}
        />
      }
      {...(readOnly ? {} : { drag })}
    />
  );
});
