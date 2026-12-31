// Phần nạp lười thử lại được (T-12-72). `lazy` của React nhớ luôn lần tải hỏng, nên "Hiện lại" sẽ gặp đúng lỗi cũ. Ở đây mỗi lần
// `RenderGuard` vẽ lại là một số khác; tải hỏng ở số trước thì số mới tải lại từ đầu.
import { type ComponentType, createContext, lazy, type LazyExoticComponent } from 'react';

let last = 0;
/** Số cho một lần vẽ của `RenderGuard`, không trùng giữa các khung. */
export const nextAttempt = (): number => (last += 1);

export const AttemptContext = createContext(0);

/** Trả hàm chọn component nạp lười cho lần vẽ `attempt` (đọc từ `AttemptContext`). */
export function retryLazy<P>(load: () => Promise<{ default: ComponentType<P> }>): (attempt: number) => LazyExoticComponent<ComponentType<P>> {
  let failed = false;
  let picked = 0;
  const create = () =>
    lazy(() =>
      load().catch((err: unknown) => {
        failed = true;
        throw err;
      }),
    );
  let current = create();
  return (attempt) => {
    if (failed && attempt !== picked) {
      failed = false;
      current = create();
    }
    picked = attempt;
    return current;
  };
}
