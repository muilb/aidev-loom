// Dọn file ghi tạm (WAL) của SQLite: nó giữ bản cũ của các trang đã ghi cho tới khi bị ghi đè.
import { BUSY_TIMEOUT_MS, type Db } from '@aidev/adapter-store';

/** Chép phần đã ghi vào file DB rồi cắt file ghi tạm về rỗng. `false` = có nơi khác đang đọc: bỏ qua, không chờ, lần sau dọn tiếp. */
export function trimLog(db: Db): boolean {
  db.exec('PRAGMA busy_timeout = 0');
  try {
    return db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get<{ busy: number }>()?.busy === 0;
  } finally {
    db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
  }
}
