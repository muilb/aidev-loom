// Kéo thẻ lên danh sách của kế hoạch (F17 R36; T-17-79): dòng nào đang có thẻ ở trên, và thả xuống đâu.
import { useState, type DragEvent } from 'react';
import type { PlanEdits } from './usePlanEdits.ts';

export function useDropTarget(edits: Pick<PlanEdits, 'dragged' | 'drop'>) {
  /** Dòng đang có thẻ kéo ở trên; `''` = chỗ trống cuối danh sách. */
  const [over, setOver] = useState<string | null>(null);
  const dragging = edits.dragged !== null;
  const hover = (e: DragEvent, target: string) => {
    if (!dragging) return;
    e.preventDefault();
    e.stopPropagation();
    setOver(target);
  };
  const drop = (e: DragEvent, target: string | null) => {
    if (!dragging) return;
    e.preventDefault();
    e.stopPropagation();
    setOver(null);
    edits.drop(target);
  };
  const leave = (e: DragEvent) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
  };
  return { over, dragging, hover, drop, leave };
}
