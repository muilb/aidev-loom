// Khoá "một engine mỗi DB" (01 §5.1, §7.2; T-16-38). Engine khởi động coi mọi session `running` là của engine đã chết
// (`recover()`), nên hai engine sống trên cùng DB làm hỏng session của nhau. Giữ `BEGIN EXCLUSIVE` trên một file SQLite
// rỗng cạnh DB: hệ điều hành nhả khoá khi tiến trình chết, không có khoá mồ côi như file chứa pid.
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { StoreOpenError } from './db.ts';

/** Chờ engine trước tắt hẳn (mở lại app ngay sau khi thoát / bị kill). */
export const ENGINE_LOCK_WAIT_MS = 5000;

export class EngineLockedError extends Error {
  readonly code = 'engine_already_running';
  constructor(file: string) {
    super(`Đã có engine khác đang chạy trên thư mục dữ liệu này (khoá ${path.basename(file)})`);
    this.name = 'EngineLockedError';
  }
}

/** Giữ tham chiếu tới khi nhả: better-sqlite3 đóng DB (mất khoá) khi đối tượng bị dọn khỏi bộ nhớ. */
const heldLocks = new Set<Database.Database>();

export interface EngineLock {
  /** Nhả khoá. Gọi nhiều lần an toàn. */
  release(): void;
}

/** Giữ khoá tới khi `release()` hoặc tiến trình kết thúc. Bên khác đang giữ quá `waitMs` → `EngineLockedError`. */
export function acquireEngineLock(file: string, waitMs = ENGINE_LOCK_WAIT_MS): EngineLock {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  let raw: Database.Database | undefined;
  try {
    raw = new Database(file, { timeout: waitMs });
    raw.exec('BEGIN EXCLUSIVE');
  } catch (e) {
    raw?.close();
    if (String((e as { code?: unknown }).code).startsWith('SQLITE_BUSY')) throw new EngineLockedError(file);
    throw new StoreOpenError(`Không khoá được ${file}: ${(e as Error).message}`, { cause: e });
  }
  const held = raw;
  heldLocks.add(held);
  return {
    release() {
      heldLocks.delete(held);
      held.close();
    },
  };
}
