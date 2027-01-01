// Màn đang thay chỗ của bảng (F17 §5): nhận việc, lập sprint, ghi nhớ hoặc đổi bảng thành thẻ nháp; đóng thì focus về nút đã mở nó.
import { useEffect, useRef, useState } from 'react';

export type BoardPage = 'accept' | 'plan' | 'table' | 'notes';

export function useBoardPage() {
  const [page, setPage] = useState<BoardPage | null>(null);
  const accept = useRef<HTMLButtonElement>(null);
  const plan = useRef<HTMLButtonElement>(null);
  const table = useRef<HTMLButtonElement>(null);
  const notes = useRef<HTMLButtonElement>(null);
  const was = useRef<BoardPage | null>(null);
  useEffect(() => {
    if (page === null && was.current !== null) ({ accept, plan, table, notes })[was.current].current?.focus();
    was.current = page;
  }, [page]);
  return { page, open: setPage, close: () => setPage(null), buttons: { accept, plan, table, notes } };
}
