// `chat.list({query, cursor})` (F04 §6): engine tìm theo tiêu đề / tin nhắn đầu (AC-04-09); trang ≤ 50, "Tải thêm".
// Realtime: chat là session → `session_upsert` của workflow `chat` trên topic `sessions` làm mới danh sách (gộp 200 ms).
import { CHAT_WORKFLOW_ID, type ChatListItem } from '@aidev/contracts';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';

/** Chờ người dùng ngừng gõ trước khi hỏi engine (ms). */
export const CHAT_SEARCH_DEBOUNCE_MS = 150;
export const CHAT_PAGE_SIZE = 50;
export const CHAT_REFETCH_DEBOUNCE_MS = 200;
export const CHAT_LIST_KEY = ['chat.list'] as const;

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

export function useChatList(rawQuery: string) {
  const engine = useEngine();
  const query = useDebounced(rawQuery.trim(), CHAT_SEARCH_DEBOUNCE_MS);
  const qc = useQueryClient();

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = engine.subscribe('sessions', (events) => {
      if (!events.some((e) => e.node.workflowId === CHAT_WORKFLOW_ID)) return;
      clearTimeout(timer);
      timer = setTimeout(() => void qc.invalidateQueries({ queryKey: CHAT_LIST_KEY }), CHAT_REFETCH_DEBOUNCE_MS);
    });
    return () => {
      clearTimeout(timer);
      off();
    };
  }, [engine, qc]);

  const q = useInfiniteQuery({
    queryKey: [...CHAT_LIST_KEY, query],
    queryFn: ({ pageParam }) =>
      engine.call('chat.list', {
        limit: CHAT_PAGE_SIZE,
        ...(query ? { query } : {}),
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const items: ChatListItem[] = q.data?.pages.flatMap((p) => p.items) ?? [];
  return { items, query, query$: q };
}
