// Tới đúng một event trong tab Sự kiện (F13 R5: bấm event ở màn Audit → mở session tại vị trí đó, T-13-18).
import type { DomainEventView } from '@aidev/contracts';
import type { UseInfiniteQueryResult } from '@tanstack/react-query';
import { useEffect, useRef, type RefObject } from 'react';

/** Event cần tới; object mới cho mỗi lần điều hướng, nên bấm lại cùng event thì cuộn lại. */
export interface EventReveal {
  eventId: number;
}

/**
 * Tải thêm trang tới khi có event cần tới. Mỗi session có vài trăm tới vài nghìn event (vài trang), nên không cần mở danh sách
 * ở giữa. Trang lỗi → dừng, "Tải thêm" (người dùng bấm) chạy lại được thì tìm tiếp.
 */
export function useLoadUntilRevealed(q: UseInfiniteQueryResult<readonly DomainEventView[]>, reveal: EventReveal | null): void {
  const { data, hasNextPage, isFetching, isFetchNextPageError, fetchNextPage } = q;
  const missing = reveal !== null && data !== undefined && !data.some((e) => e.id === reveal.eventId);
  // Đang làm mới các trang đã có thì chờ: `fetchNextPage` lúc đó huỷ lượt làm mới.
  const load = missing && hasNextPage && !isFetching && !isFetchNextPageError;
  useEffect(() => {
    if (load) void fetchNextPage();
  }, [load, fetchNextPage]);
}

/** Hàng của event cần tới (`reveal` khác null): bung ra, cuộn tới và nhận focus, mỗi lần điều hướng một lần. */
export function useRevealRow(reveal: EventReveal | null, expand: () => void): RefObject<HTMLTableRowElement | null> {
  const row = useRef<HTMLTableRowElement>(null);
  const expandRef = useRef(expand);
  useEffect(() => {
    expandRef.current = expand;
  });
  useEffect(() => {
    if (reveal === null) return;
    expandRef.current();
    row.current?.scrollIntoView?.({ block: 'start' });
    row.current?.focus({ preventScroll: true });
  }, [reveal]);
  return row;
}
