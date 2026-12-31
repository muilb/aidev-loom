// `session.events` (F03 R7): event miền của session, mới nhất trước, theo trang (trang đầu là các event mới nhất, "Tải thêm"
// lấy event cũ hơn; cursor = id của event cuối trang, như kernel).
// Realtime: event mới đến qua topic `session:<id>` được gộp vào trang đầu (không poll). Cursor là id nên trang đầu dài ra
// không làm trang sau trùng hay sót event. Event đến trong lúc đang tải được giữ tạm rồi gộp sau khi tải xong,
// vì kết quả tải (đọc DB trước khi event đó ghi) sẽ đè lên cache.
import type { ApiOutput, DomainEventView, Id } from '@aidev/contracts';
import { hashKey, useInfiniteQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';

/** Số event mỗi trang (engine cho tối đa 500). */
export const EVENTS_PAGE = 200;

export const eventsKey = (sessionId: Id) => ['session.events', { sessionId }] as const;

type EventsData = InfiniteData<ApiOutput<'session.events'>, string | null>;

/**
 * Gộp event realtime vào trang đầu: bỏ trùng theo id; giữ thứ tự id giảm dần kể cả khi event đến ngược thứ tự. Event có id
 * thuộc khoảng của các trang sau (≤ cursor của trang đầu) thì bỏ qua: trang đó đã có hoặc "Tải thêm" sẽ lấy được.
 */
export function prependLive(data: EventsData | undefined, live: readonly DomainEventView[]): EventsData | undefined {
  const first = data?.pages[0];
  if (!data || !first || live.length === 0) return data;
  const from = Number(first.nextCursor ?? 0);
  const seen = new Set(data.pages.flatMap((p) => p.items.map((e) => e.id)));
  const fresh = new Map<number, DomainEventView>();
  for (const e of live) if (e.id > from && !seen.has(e.id)) fresh.set(e.id, e);
  if (fresh.size === 0) return data;
  const items = [...first.items, ...fresh.values()].sort((a, b) => b.id - a.id);
  return { ...data, pages: [{ ...first, items }, ...data.pages.slice(1)] };
}

export function useSessionEvents(sessionId: Id, enabled: boolean) {
  const engine = useEngine();
  const qc = useQueryClient();
  /** Event đến trong lúc query đang tải; gộp sau khi tải xong. */
  const pending = useRef(new Map<number, DomainEventView>());

  useEffect(() => {
    pending.current.clear();
    return engine.subscribe(`session:${sessionId}`, (msgs) => {
      const live = msgs.flatMap((m) => (m.type === 'event' && m.event.sessionId === sessionId ? [m.event] : []));
      if (live.length === 0) return;
      if (qc.isFetching({ queryKey: eventsKey(sessionId), exact: true }) > 0) for (const e of live) pending.current.set(e.id, e);
      qc.setQueryData<EventsData>(eventsKey(sessionId), (d) => prependLive(d, live));
    });
  }, [engine, qc, sessionId]);

  // Theo trạng thái thật của cache, không theo `isFetching` của lần vẽ: effect của một lần vẽ có thể chạy sau khi lượt tải kế đã bắt đầu. Bỏ
  // event khỏi hàng chờ lúc đó thì kết quả tải đè mất nó.
  useEffect(() => {
    const cache = qc.getQueryCache();
    const hash = hashKey(eventsKey(sessionId));
    return cache.subscribe(({ type, query }) => {
      if (type !== 'updated' || query.queryHash !== hash || query.state.fetchStatus === 'fetching' || pending.current.size === 0) return;
      const live = [...pending.current.values()];
      pending.current.clear();
      qc.setQueryData<EventsData>(eventsKey(sessionId), (d) => prependLive(d, live));
    });
  }, [qc, sessionId]);

  return useInfiniteQuery({
    queryKey: eventsKey(sessionId),
    enabled,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => engine.call('session.events', { sessionId, order: 'desc', limit: EVENTS_PAGE, ...(pageParam === null ? {} : { cursor: pageParam }) }),
    getNextPageParam: (last) => last.nextCursor,
    select: (d): readonly DomainEventView[] => d.pages.flatMap((p) => p.items),
    // Event chỉ được gộp khi màn session đang mở: quay lại session đã xem thì cache cũ thiếu event ở giữa. Query mount lúc
    // tab còn đóng (`enabled: false`), nên `refetchOnMount` không đủ; `staleTime: 0` để lúc mở tab luôn tải lại.
    staleTime: 0,
  });
}
