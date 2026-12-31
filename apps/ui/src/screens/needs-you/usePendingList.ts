// Danh sách màn Cần bạn (F16 R6): `approvals.pending`, cũ nhất trước (thứ tự của engine), "Tải thêm" theo cursor.
// Topic `approvals` → đọc lại mọi trang đang hiện từ đầu, nên việc vừa quyết ở nơi khác mất khỏi danh sách; không poll.
import type { ApprovalSummary } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { whileOpen } from '../../engine/while-open.ts';
import { reload } from '../sessions/need-you/reload.ts';

export const NEEDS_YOU_PAGE_SIZE = 50;
/** Tiền tố `approvals.pending`: thẻ duyệt tự làm mới khoá này sau khi quyết. */
const KEY = ['approvals.pending', 'list'] as const;

export interface PendingList {
  items: ApprovalSummary[];
  /** Số trang đã đọc. */
  pages: number;
  hasMore: boolean;
}

export function usePendingList() {
  const engine = useEngine();
  const qc = useQueryClient();
  // Số trang muốn hiện. Không dùng `useInfiniteQuery`: event tới lúc đang tải trang sau sẽ huỷ lượt tải đó và mất lần bấm.
  const wanted = useRef(1);
  useEffect(() => engine.subscribe('approvals', () => reload(qc, KEY)), [engine, qc]);

  const q = useQuery<PendingList>({
    queryKey: KEY,
    ...whileOpen(async () => {
      const items: ApprovalSummary[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const page: { items: ApprovalSummary[]; nextCursor: string | null } = await engine.call('approvals.pending', { limit: NEEDS_YOU_PAGE_SIZE, ...(cursor === null ? {} : { cursor }) });
        items.push(...page.items);
        cursor = page.nextCursor;
        pages += 1;
      } while (cursor !== null && pages < wanted.current);
      return { items, pages, hasMore: cursor !== null };
    }),
    gcTime: 0,
  });

  const loaded = q.data?.pages ?? 0;
  const refresh = useCallback(() => reload(qc, KEY), [qc]);
  const loadMore = useCallback(() => {
    // Theo số trang đang hiện: bấm đúp chỉ thêm một trang.
    wanted.current = loaded + 1;
    refresh();
  }, [loaded, refresh]);
  return { data: q.data, error: q.error, refresh, loadMore };
}
