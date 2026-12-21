import type { QueryClient, QueryKey } from '@tanstack/react-query';

/**
 * Đọc lại sau một event. `invalidateQueries` không huỷ lần đọc ĐẦU TIÊN đang dở (chưa có dữ liệu), nên event tới lúc đó
 * sẽ bị mất và màn giữ bản đọc cũ → huỷ trước rồi mới đọc lại.
 */
export function reload(qc: QueryClient, queryKey: QueryKey): void {
  void qc.cancelQueries({ queryKey }).then(() => qc.invalidateQueries({ queryKey }));
}
