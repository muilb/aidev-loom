// Mở kho dữ liệu của trạm: một file SQLite riêng, `synchronous = FULL` (plan F17 §9).
import { openDb, openStore, schemaVersion, type Db } from '@aidev/adapter-store';
import { newId } from './ids.ts';
import { STATION_MIGRATIONS } from './schema.ts';

/** DB có dữ liệu của bản trạm cũ: gọi `copy` trước khi nâng. File trống, mới hơn hay không đọc được thì thôi, để lúc mở báo đúng lỗi. */
export function beforeUpgrade(file: string, copy: (old: Db) => void): void {
  const db = openDb(file);
  try {
    const version = schemaVersion(db);
    if (version > 0 && version < STATION_MIGRATIONS.length) copy(db);
  } finally {
    db.close();
  }
}

/** Mở (tạo nếu chưa có) DB của trạm; lần đầu cấp mã đợt dữ liệu, giữ nguyên cho tới khi khôi phục bản sao lưu (R32). */
export function openStationStore(file: string, now: number = Date.now()): Db {
  const db = openStore(file, STATION_MIGRATIONS);
  // Theo từng kết nối, không lưu trong file: SQLite ghi đè chỗ trống khi xoá hay sửa dòng.
  db.exec('PRAGMA secure_delete = ON');
  db.prepare("INSERT INTO meta (key, value) VALUES ('epoch', ?) ON CONFLICT (key) DO NOTHING").run(newId(now));
  return db;
}

/** Đổi mã đợt dữ liệu: mọi app bỏ bản sao đang có và tải lại cả bảng (R32). */
export function renewEpoch(db: Db, now: number): void {
  db.prepare("UPDATE meta SET value = ? WHERE key = 'epoch'").run(newId(now));
}

export function readEpoch(db: Db): string {
  const row = db.prepare("SELECT value FROM meta WHERE key = 'epoch'").get<{ value: string }>();
  if (!row) throw new Error('station: DB thiếu mã đợt dữ liệu');
  return row.value;
}
