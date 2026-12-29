// Đích `event` của lần điều hướng (F13 R5: bấm event ở màn Audit) → event cần tới trong tab Sự kiện của session này.
import { useEffect, useRef, useState } from 'react';
import type { ScreenTarget } from '../../../shell/context.tsx';
import type { EventReveal } from '../events/reveal.ts';

/**
 * Mỗi đích (object mới cho mỗi lần điều hướng) gọi `onArrive` một lần để mở tab Sự kiện. `clear`: người dùng đi chỗ khác, thôi
 * không tới event nữa. Khung bỏ đích ở lần điều hướng sau, nên mở lại session không nhảy tới event cũ.
 */
export function useEventReveal(target: ScreenTarget | null, onArrive: () => void): { reveal: EventReveal | null; clear(): void } {
  const [reveal, setReveal] = useState<EventReveal | null>(null);
  const arrive = useRef(onArrive);
  useEffect(() => {
    arrive.current = onArrive;
  });
  useEffect(() => {
    if (target === null) return;
    arrive.current();
    setReveal({ eventId: Number(target.id) });
  }, [target]);
  return { reveal, clear: () => setReveal(null) };
}
