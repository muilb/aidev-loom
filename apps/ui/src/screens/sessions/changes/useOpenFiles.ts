// File đang mở ở tab Thay đổi (F03 R5). "Mở tất cả" mở lần lượt: file sau chỉ mở khi file trước tải xong (hay lỗi), nên mỗi
// lúc chỉ có một `session.diff` theo file, và "Thu tất cả" giữa chừng thì phần còn lại không tải nữa.
import type { DiffFileView } from '@aidev/contracts';
import { useCallback, useEffect, useState } from 'react';

interface State {
  open: ReadonlySet<string>;
  /** File chờ mở của "Mở tất cả"; phần tử đầu là file đang tải. */
  queue: readonly string[];
}

const NONE: State = { open: new Set(), queue: [] };

/** Bỏ file đầu hàng rồi mở file kế tiếp chưa mở. */
function next({ open, queue }: State): State {
  const rest = queue.slice(1).filter((p) => !open.has(p));
  return { open: rest[0] === undefined ? open : new Set(open).add(rest[0]), queue: rest };
}

export function useOpenFiles(files: readonly DiffFileView[] | undefined) {
  const [state, setState] = useState(NONE);
  const settled = useCallback((path: string) => setState((s) => (s.queue[0] === path ? next(s) : s)), []);
  const open = useCallback((path: string) => setState((s) => (s.open.has(path) ? s : { ...s, open: new Set(s.open).add(path) })), []);
  // File đang chờ tải biến mất khi danh sách làm mới → không có gì báo xong, tự đi tiếp.
  const head = state.queue[0];
  const gone = head !== undefined && files !== undefined && !files.some((f) => f.path === head);
  useEffect(() => {
    if (gone) settled(head);
  }, [gone, head, settled]);
  return {
    isOpen: (path: string) => state.open.has(path),
    open,
    settled,
    toggle: (path: string) =>
      setState((s) => {
        const set = new Set(s.open);
        if (!set.delete(path)) return { ...s, open: set.add(path) };
        return s.queue[0] === path ? next({ open: set, queue: s.queue }) : { ...s, open: set };
      }),
    // Phần tử rỗng đầu hàng: chỗ của "file vừa xong" để `next` bỏ đi.
    openAll: () => setState((s) => next({ open: s.open, queue: ['', ...(files ?? []).map((f) => f.path)] })),
    closeAll: () => setState(NONE),
  };
}
