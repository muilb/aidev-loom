// `session.events` (F03 R7): event miền của session, cũ trước, theo trang (cursor = id của event cuối trang, như kernel).
// Realtime: event mới đến qua topic `session:<id>` được gộp vào trang cuối khi đã tải tới cuối danh sách (không poll);
// chưa tới trang cuối thì "Tải thêm" sẽ lấy được. Event đến trong lúc đang tải được giữ tạm rồi gộp sau khi tải xong,
// vì kết quả tải (đọc DB trước khi event đó ghi) sẽ đè lên cache.
import type { ApiOutput, DomainEventView, Id } from '@aidev/contracts';
import { useInfiniteQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';

/** Số event mỗi trang (engine cho tối đa 500). */
export const EVENTS_PAGE = 200;

export const eventsKey = (sessionId: Id) => ['session.events', { sessionId }] as const;

type EventsData = InfiniteData<ApiOutput<'session.events'>, string | null>;

/**
 * Gộp event realtime vào trang cuối: chỉ khi trang cuối đã là cuối danh sách; bỏ trùng theo id; giữ thứ tự id kể cả khi
 * event đến ngược thứ tự. Event có id thuộc khoảng của trang trước (≤ cursor của trang cuối) thì bỏ qua.
 */
export function appendLive(data: EventsData | undefined, live: readonly DomainEventView[]): EventsData | undefined {
  const last = data?.pages.at(-1);
  if (!data || !last || last.nextCursor !== null || live.length === 0) return data;
  const from = Number(data.pageParams.at(-1) ?? 0);
  const seen = new Set(data.pages.flatMap((p) => p.items.map((e) => e.id)));
  const fresh = new Map<number, DomainEventView>();
  for (const e of live) if (e.id > from && !seen.has(e.id)) fresh.set(e.id, e);
  if (fresh.size === 0) return data;
  const items = [...last.items, ...fresh.values()].sort((a, b) => a.id - b.id);
  return { ...data, pages: [...data.pages.slice(0, -1), { ...last, items }] };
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
      qc.setQueryData<EventsData>(eventsKey(sessionId), (d) => appendLive(d, live));
    });
  }, [engine, qc, sessionId]);

  const q = useInfiniteQuery({
    queryKey: eventsKey(sessionId),
    enabled,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => engine.call('session.events', { sessionId, limit: EVENTS_PAGE, ...(pageParam === null ? {} : { cursor: pageParam }) }),
    getNextPageParam: (last) => last.nextCursor,
    select: (d): readonly DomainEventView[] => d.pages.flatMap((p) => p.items),
    // Event chỉ nối khi màn session đang mở: quay lại session đã xem thì cache cũ thiếu event ở giữa. Query mount lúc
    // tab còn đóng (`enabled: false`), nên `refetchOnMount` không đủ; `staleTime: 0` để lúc mở tab luôn tải lại.
    staleTime: 0,
  });

  const { isFetching, dataUpdatedAt } = q;
  useEffect(() => {
    if (isFetching || pending.current.size === 0) return;
    const live = [...pending.current.values()];
    pending.current.clear();
    qc.setQueryData<EventsData>(eventsKey(sessionId), (d) => appendLive(d, live));
  }, [isFetching, dataUpdatedAt, qc, sessionId]);

  return q;
}
