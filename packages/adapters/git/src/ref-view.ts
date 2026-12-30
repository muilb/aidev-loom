// Đọc mỗi ref một lần trong một lần tạo session (T-10-19). Một lần tạo hỏi cùng một ref hàng chục lần (workflow, cổng project,
// resolve agent, snapshot), mỗi lần ba process git. Trong `withRefView`, kết quả được nhớ theo (client, thư mục repo, ref) và
// chỉ dùng cho đúng lần tạo đó: lần tạo khác, repo khác hay việc còn chạy sau khi phạm vi đóng đều đọc lại. Mỗi lệnh đổi ref
// của engine (`refsMoved`, gọi ở `createGitClient`) làm mọi kết quả đọc trước đó hết dùng, nên không ai nhận sha từ trước khi
// fetch. Không nhớ lỗi: bước sau đọc lại như chưa có gì.
//
// Lệnh chỉ đọc của Engine API chạy trong `withSharedReads` (T-16-61): như trên, và nhiều lệnh cùng lúc dùng chung lần đọc còn đang chạy, vì một tab
// gọi năm sáu lệnh một lượt. Lần đọc xong là bỏ khỏi chỗ chung, nên mở lại màn thì luôn đọc git mới. Chỗ ghi và chỗ quyết định tin cậy là lệnh
// ghi, không vào phạm vi này: luôn tự đọc. Ref đổi từ ngoài app (dev gõ git) thì `refsMoved` không biết: lệnh chỉ đọc bắt đầu đúng lúc một lần đọc
// còn đang chạy có thể nhận kết quả từ trước khi đổi; lần hỏi sau đó thấy bản mới.
import { AsyncLocalStorage } from 'node:async_hooks';

interface RefView {
  open: boolean;
  localTimeoutMs: number | undefined;
  /** Dùng chung lần đọc còn đang chạy với phạm vi khác cũng `shared`. */
  shared: boolean;
  /** Theo client git (đối tượng), rồi theo khoá. */
  reads: Map<object, Map<string, Promise<unknown>>>;
}

const views = new AsyncLocalStorage<RefView>();
/** Lần đọc còn đang chạy của các phạm vi `shared`. */
const running = new WeakMap<object, Map<string, Promise<unknown>>>();
/** Tăng sau mỗi lệnh git của engine có thể đổi ref; là một phần của khoá nhớ. */
let moves = 0;

export function refsMoved(): void {
  moves++;
}

/** Hạn của một lệnh git tại máy trong phạm vi đang chạy, kể cả khi phạm vi đã đóng mà lệnh còn chạy tiếp. */
export const viewTimeoutMs = (): number | undefined => views.getStore()?.localTimeoutMs;

/** Chạy `fn` trong một phạm vi đọc mới; `localTimeoutMs`: hạn của mỗi lệnh git tại máy trong đó, vắng thì theo client. `fn` xong (hay ném) thì phạm vi đóng, kể cả với việc `fn` khởi động mà không chờ. */
export async function withRefView<T>(fn: () => Promise<T>, localTimeoutMs?: number): Promise<T> {
  const now = views.getStore();
  // Lệnh chỉ đọc tự mở phạm vi: giữ phạm vi chung đang có.
  if (now?.open && now.shared && localTimeoutMs === undefined) return fn();
  return inView({ open: true, localTimeoutMs, shared: false, reads: new Map() }, fn);
}

/** Phạm vi đọc của một lệnh chỉ đọc. */
export const withSharedReads = <T>(fn: () => Promise<T>): Promise<T> => inView({ open: true, localTimeoutMs: undefined, shared: true, reads: new Map() }, fn);

async function inView<T>(view: RefView, fn: () => Promise<T>): Promise<T> {
  try {
    return await views.run(view, fn);
  } finally {
    view.open = false;
  }
}

/** Trong phạm vi đọc: `read` chạy một lần cho mỗi `key` của client `git` (các lời gọi cùng lúc dùng chung). Ngoài phạm vi: chạy thẳng. */
export function readOnce<T>(git: object, key: string, read: () => Promise<T>): Promise<T> {
  const view = views.getStore();
  if (!view?.open) return read();
  const reads = view.reads.get(git) ?? new Map<string, Promise<unknown>>();
  view.reads.set(git, reads);
  const at = `${moves}\0${key}`;
  const known = reads.get(at);
  if (known) return known as Promise<T>;
  const reading = view.shared ? joined(git, at, read) : read();
  reads.set(at, reading);
  reading.catch(() => reads.delete(at));
  return reading;
}

function joined<T>(git: object, at: string, read: () => Promise<T>): Promise<T> {
  const now = running.get(git) ?? new Map<string, Promise<unknown>>();
  running.set(git, now);
  const known = now.get(at);
  if (known) return known as Promise<T>;
  const reading = read().finally(() => now.delete(at));
  now.set(at, reading);
  return reading;
}
