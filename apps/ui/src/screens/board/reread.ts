// Đọc lại dữ liệu bảng khi engine báo đổi (F17 R24). `board.get` có thể mất vài giây vì phải tra workflow, còn tin tới dồn dập lúc session
// chạy: bỏ lần đọc dở để đọc lại từ đầu thì màn đứng mãi ở bản cũ.
import type { Query, QueryClient, QueryKey } from '@tanstack/react-query';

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
export const reread = (qc: QueryClient, queryKey: QueryKey): Promise<unknown> =>
  Promise.all(qc.getQueryCache().findAll({ queryKey }).map((query) => rereadOne(qc, query)));
