// Dọn file ghi tạm (WAL) của SQLite lúc trạm khởi động rồi đều đặn (plan F17 §9): nó giữ bản cũ của các trang đã ghi cho tới khi bị ghi đè.
import { BUSY_TIMEOUT_MS, type Db } from '@aidev/adapter-store';

const EVERY_MS = 10 * 60 * 1000;
const RETRY_MS = 30 * 1000;

/** Chép phần đã ghi vào file DB rồi cắt file ghi tạm về rỗng. `false` = có nơi khác đang đọc: bỏ qua, không chờ, lần sau dọn tiếp. */
export function trimLog(db: Db): boolean {
  db.exec('PRAGMA busy_timeout = 0');
  try {
    return db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get<{ busy: number }>()?.busy === 0;
  } finally {
    db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
  }
}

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
