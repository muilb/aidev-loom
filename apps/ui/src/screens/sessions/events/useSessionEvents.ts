// `session.events` (F03 R7): event miền của session, cũ trước, theo trang (cursor = id của event cuối trang, như kernel).
// Realtime: event mới đến qua topic `session:<id>` được nối vào cuối khi đã tải tới trang cuối (không poll); chưa tới
// trang cuối thì "Tải thêm" sẽ lấy được.
import type { ApiOutput, DomainEventView, Id } from '@aidev/contracts';
import { useInfiniteQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';

/** Số event mỗi trang (engine cho tối đa 500). */
export const EVENTS_PAGE = 200;

export const eventsKey = (sessionId: Id) => ['session.events', { sessionId }] as const;

type EventsData = InfiniteData<ApiOutput<'session.events'>, string | null>;

/** Nối event mới vào trang cuối, bỏ trùng id; chỉ khi trang cuối đã là cuối danh sách. */
export function appendLive(data: EventsData | undefined, live: readonly DomainEventView[]): EventsData | undefined {
  const last = data?.pages.at(-1);
  if (!data || !last || last.nextCursor !== null || live.length === 0) return data;
  const top = Math.max(0, ...data.pages.flatMap((p) => p.items.map((e) => e.id)));
  const fresh = live.filter((e) => e.id > top).sort((a, b) => a.id - b.id);
  if (fresh.length === 0) return data;
  return { ...data, pages: [...data.pages.slice(0, -1), { ...last, items: [...last.items, ...fresh] }] };
}

export function useSessionEvents(sessionId: Id, enabled: boolean) {
  const engine = useEngine();
  const qc = useQueryClient();

  useEffect(
    () =>
      engine.subscribe(`session:${sessionId}`, (msgs) => {
        const live = msgs.flatMap((m) => (m.type === 'event' && m.event.sessionId === sessionId ? [m.event] : []));
        if (live.length > 0) qc.setQueryData<EventsData>(eventsKey(sessionId), (d) => appendLive(d, live));
      }),
    [engine, qc, sessionId],
  );

  return useInfiniteQuery({
    queryKey: eventsKey(sessionId),
    enabled,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => engine.call('session.events', { sessionId, limit: EVENTS_PAGE, ...(pageParam === null ? {} : { cursor: pageParam }) }),
    getNextPageParam: (last) => last.nextCursor,
    select: (d): readonly DomainEventView[] => d.pages.flatMap((p) => p.items),
    // Event chỉ nối khi màn đang mở; quay lại thì cache có thể thiếu (`staleTime: Infinity`).
    refetchOnMount: 'always',
  });
}
