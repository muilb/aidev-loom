// Dọn file ghi tạm của DB lúc trạm khởi động rồi đều đặn (plan F17 §9), để dòng đã xoá không nằm lại ở đó.
import type { Db } from '@aidev/adapter-store';
import { trimLog } from '@aidev/station-board';

const EVERY_MS = 10 * 60 * 1000;
const RETRY_MS = 30 * 1000;

/** Có nơi khác đang đọc thì thử lại sớm. Gặp lỗi thì báo rồi chờ lần sau; trạm vẫn chạy. Trả hàm dừng. */
export function startLogTrim(db: Db, onError: (error: unknown) => void): () => void {
  let timer: ReturnType<typeof setTimeout>;
  const run = (): void => {
    let done = true;
    try {
      done = trimLog(db);
    } catch (e) {
      onError(e);
    }
    timer = setTimeout(run, done ? EVERY_MS : RETRY_MS);
    timer.unref();
  };
  run();
  return () => clearTimeout(timer);
}
