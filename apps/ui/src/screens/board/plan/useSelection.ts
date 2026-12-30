// Các thẻ đang được chọn trong một danh sách (F17 R36; T-17-79). Thẻ rời danh sách thì tự thôi được chọn.
import { useState } from 'react';

export function useSelection(ids: readonly string[]) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  /** Theo thứ tự của danh sách. */
  const chosen = ids.filter((id) => picked.has(id));
  // Quên hẳn thẻ đã rời danh sách, để lúc nó quay lại thì không tự được chọn.
  if (chosen.length < picked.size) setPicked(new Set(chosen));
  return {
    chosen,
    has: (id: string) => picked.has(id),
    toggle: (id: string, on: boolean) =>
      setPicked((old) => {
        const next = new Set(old);
        if (on) next.add(id);
        else next.delete(id);
        return next;
      }),
    setAll: (on: boolean) => setPicked(new Set(on ? ids : [])),
    state: chosen.length === 0 ? ('none' as const) : chosen.length === ids.length ? ('all' as const) : ('some' as const),
  };
}
export type Selection = ReturnType<typeof useSelection>;
