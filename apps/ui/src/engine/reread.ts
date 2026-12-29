// Đọc lại khi engine báo đổi (F17 R24, F03 R2). `invalidateQueries` không đủ khi đang đọc dở: lần đọc đầu tiên thì nó bỏ qua tin, nên màn
// đứng ở bản cũ; các lần sau thì nó đọc lại từ đầu, nên tin tới dồn dập làm màn không bao giờ có bản mới.
import type { Query, QueryClient, QueryFilters, QueryKey } from '@tanstack/react-query';

/** Lần đọc thêm đang chờ lần đọc hiện tại xong. */
const following = new WeakMap<Query, Promise<void>>();

function untilIdle(qc: QueryClient, query: Query): Promise<void> {
  return new Promise((resolve) => {
    const cache = qc.getQueryCache();
    const off = cache.subscribe((e) => {
      if (e.query !== query || (query.state.fetchStatus !== 'idle' && e.type !== 'removed')) return;
      off();
      resolve();
    });
  });
}

function rereadOne(qc: QueryClient, query: Query): Promise<void> {
  const again = () => qc.invalidateQueries({ queryKey: query.queryKey, exact: true });
  if (query.state.fetchStatus === 'idle') return again();
  const waiting = following.get(query);
  if (waiting) return waiting;
  const next = untilIdle(qc, query).then(() => (following.delete(query), again()));
  following.set(query, next);
  return next;
}

/** Đang đọc thì để đọc xong và hiện ra, rồi đọc thêm đúng một lần. Xong khi đã có bản đọc sau lúc gọi. */
export const reread = (qc: QueryClient, which: QueryKey | Pick<QueryFilters, 'predicate'>): Promise<unknown> =>
  Promise.all(qc.getQueryCache().findAll('predicate' in which ? which : { queryKey: which as QueryKey }).map((query) => rereadOne(qc, query)));
