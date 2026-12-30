// Màn đang thay chỗ của bảng (F17 §5): nhận việc hoặc lập sprint; đóng thì focus về nút đã mở nó.
import { useEffect, useRef, useState } from 'react';

export type BoardPage = 'accept' | 'plan';

export function useBoardPage() {
  const [page, setPage] = useState<BoardPage | null>(null);
  const accept = useRef<HTMLButtonElement>(null);
  const plan = useRef<HTMLButtonElement>(null);
  const was = useRef<BoardPage | null>(null);
  useEffect(() => {
    if (page === null && was.current !== null) (was.current === 'accept' ? accept : plan).current?.focus();
    was.current = page;
  }, [page]);
  return { page, open: setPage, close: () => setPage(null), buttons: { accept, plan } };
}
