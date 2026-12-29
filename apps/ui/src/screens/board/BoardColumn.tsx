// Một cột của bảng (F17 §5, AC-17-41; T-17-64). Cột nào cũng đổi màu lúc có thẻ kéo ở trên; cột ẩn vẫn nhận thẻ thả vào.
import { useState, type DragEvent, type ReactNode } from 'react';
import { ColumnHead, type ColumnHeadProps } from './ColumnHead.tsx';

export interface BoardColumnProps extends ColumnHeadProps {
  /** Đang kéo một thẻ của bảng này. */
  dragging: boolean;
  onDrop(e: DragEvent): void;
  children: ReactNode;
}

export function BoardColumn({ dragging, onDrop, children, ...head }: BoardColumnProps) {
  const { column, hidden } = head;
  const [over, setOver] = useState(false);
  // Thả lên một thẻ thì cột không nhận `drop`: hết kéo là bỏ dấu, lần kéo sau không còn sáng sẵn.
  if (over && !dragging) setOver(false);
  return (
    <section
      className={hidden ? 'bd-column bd-column-hidden' : 'bd-column'}
      aria-labelledby={`bd-col-${column}`}
      data-over={(dragging && over) || undefined}
      onDragOver={(e) => {
        if (!dragging) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
      onDrop={onDrop}
    >
      <ColumnHead {...head} />
      {!hidden && children}
    </section>
  );
}
