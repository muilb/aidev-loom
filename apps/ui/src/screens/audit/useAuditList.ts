// `audit.list` (F13 R5, INV-11): mới trước, theo trang cursor; "Tải thêm" lấy trang cũ hơn. Không nghe realtime: màn Audit
// là bản xem lại, quay lại màn hay danh sách, hoặc đổi bộ lọc thì tải lại (`useScreenReturn` ở `index.tsx`).
import type { AuditEventView, AuditFilter } from '@aidev/contracts';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useEngine } from '../../engine/EngineProvider.tsx';

/** Số event mỗi trang (engine cho tối đa `AUDIT_PAGE_MAX` = 200). */
export const AUDIT_PAGE = 50;

/** `filter` null = bộ lọc sai (khoảng ngày ngược), `shown` sai = đang xem báo cáo usage: không gọi engine. */
export function useAuditList(filter: AuditFilter | null, shown: boolean) {
  const engine = useEngine();
  return useInfiniteQuery({
    queryKey: ['audit.list', filter],
    enabled: shown && filter !== null,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => engine.call('audit.list', { filter: filter ?? {}, limit: AUDIT_PAGE, ...(pageParam === null ? {} : { cursor: pageParam }) }),
    getNextPageParam: (last) => last.nextCursor,
    select: (d): readonly AuditEventView[] => d.pages.flatMap((p) => p.items),
    staleTime: 0,
  });
}
