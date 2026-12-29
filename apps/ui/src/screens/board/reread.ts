// Đọc lại dữ liệu bảng khi engine báo đổi (F17 R24). `board.get` có thể mất vài giây vì phải tra workflow, còn tin tới dồn dập lúc session
// chạy: bỏ lần đọc dở để đọc lại từ đầu thì màn đứng mãi ở bản cũ.
import type { Query, QueryClient, QueryKey } from '@tanstack/react-query';

/** Quá hạn này thì coi lần đọc đang chạy là bị treo. Lần đọc chậm nhất đo được trên máy yếu là khoảng 7 giây. */
const STUCK_MS = 15_000;

/** Lần đọc thêm đang chờ lần đọc hiện tại xong. */
const following = new WeakMap<Query, Promise<void>>();

/** Xong khi lần đọc đang chạy đã xong, hoặc đã quá hạn chờ. */
function untilIdle(qc: QueryClient, query: Query): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      off();
      clearTimeout(timer);
      resolve();
    };
    const off = qc.getQueryCache().subscribe((e) => {
      if (e.query === query && (query.state.fetchStatus === 'idle' || e.type === 'removed')) done();
    });
    const timer = setTimeout(done, STUCK_MS);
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

/** Đang đọc thì để đọc xong và hiện ra, rồi đọc thêm đúng một lần; lần đọc bị treo thì bỏ nó và đọc lại. Xong khi đã có bản đọc sau lúc gọi. */
export const reread = (qc: QueryClient, queryKey: QueryKey): Promise<unknown> =>
  Promise.all(qc.getQueryCache().findAll({ queryKey }).map((query) => rereadOne(qc, query)));
