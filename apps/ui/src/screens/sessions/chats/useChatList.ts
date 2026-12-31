// `chat.list({query, cursor})` (F04 §6): engine tìm theo tiêu đề / tin nhắn đầu (AC-04-09); trang ≤ 50, "Tải thêm".
// Realtime: chat là session → `session_upsert` của workflow `chat` trên topic `sessions` làm mới danh sách (gộp 200 ms).
import { CHAT_LIST_MAX, CHAT_WORKFLOW_ID, type ChatListItem, type Id } from '@aidev/contracts';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { reread } from '../../../engine/reread.ts';
import type { EngineTransport } from '../../../engine/transport.ts';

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

interface ChatPage {
  items: ChatListItem[];
  nextCursor: string | null;
}

/**
 * Một trang danh sách. `chat.list` không lọc theo project, nên cửa sổ project (F16 R24) đọc tiếp các trang tới khi đủ một
 * trang chat của project đó hoặc hết; "Tải thêm" đi tiếp từ cursor của trang cuối đã đọc.
 */
async function readPage(engine: EngineTransport, query: string, start: string | null, onlyProject: Id | undefined): Promise<ChatPage> {
  const items: ChatListItem[] = [];
  let cursor = start;
  do {
    const page = await engine.call('chat.list', {
      limit: onlyProject ? CHAT_LIST_MAX : CHAT_PAGE_SIZE,
      ...(query ? { query } : {}),
      ...(cursor ? { cursor } : {}),
    });
    items.push(...(onlyProject ? page.items.filter((c) => c.projectId === onlyProject) : page.items));
    cursor = page.nextCursor;
  } while (onlyProject && cursor !== null && items.length < CHAT_PAGE_SIZE);
  return { items, nextCursor: cursor };
}

/** `onlyProject`: chỉ chat của project đó. */
export function useChatList(rawQuery: string, onlyProject?: Id) {
  const engine = useEngine();
  const query = useDebounced(rawQuery.trim(), CHAT_SEARCH_DEBOUNCE_MS);
  const qc = useQueryClient();

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = engine.subscribe('sessions', (events) => {
      if (!events.some((e) => e.node.workflowId === CHAT_WORKFLOW_ID)) return;
      clearTimeout(timer);
      timer = setTimeout(() => void reread(qc, CHAT_LIST_KEY), CHAT_REFETCH_DEBOUNCE_MS);
    });
    return () => {
      clearTimeout(timer);
      off();
    };
  }, [engine, qc]);

  const q = useInfiniteQuery({
    queryKey: [...CHAT_LIST_KEY, query, ...(onlyProject ? [onlyProject] : [])],
    queryFn: ({ pageParam }) => readPage(engine, query, pageParam, onlyProject),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const items: ChatListItem[] = q.data?.pages.flatMap((p) => p.items) ?? [];
  return { items, query, query$: q };
}
