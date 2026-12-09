// Interface hẹp của DB cho kernel + cài đặt bằng better-sqlite3 (ADR-005 §Quyết định 2, 3).
// Chỉ package này import `better-sqlite3` (quy tắc dependency-cruiser `only-store-imports-better-sqlite3`).
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

// tạm: thay bằng import từ @aidev/contracts khi N-a merge
export interface DbStatement {
  run(...params: unknown[]): { changes: number; lastInsertRowid: number | bigint };
  get<T = unknown>(...params: unknown[]): T | undefined;
  all<T = unknown>(...params: unknown[]): T[];
  iterate<T = unknown>(...params: unknown[]): IterableIterator<T>;
}

// tạm: thay bằng import từ @aidev/contracts khi N-a merge
export interface Db {
  exec(sql: string): void;
  prepare(sql: string): DbStatement;
  tx<T>(fn: () => T): T;
  close(): void;
}

/** DB trong bộ nhớ (không WAL) — chỉ dùng cho test nhanh, không dùng ở app. */
export const MEMORY_DB = ':memory:';

/** Chờ khoá ghi của connection khác tối đa 5 s (ADR-005 §3). */
export const BUSY_TIMEOUT_MS = 5000;

export class StoreOpenError extends Error {
  readonly code = 'store_open_failed';
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'StoreOpenError';
  }
}

/**
 * Mở (tạo nếu chưa có) DB SQLite với PRAGMA của ADR-005:
 * `journal_mode=WAL`, `foreign_keys=ON`, `busy_timeout=5000`, `synchronous=FULL`.
 * Thư mục cha được tạo nếu thiếu. Không chạy migration — dùng `openStore` cho việc đó.
 */
export function openDb(file: string): Db {
  const memory = file === MEMORY_DB;
  if (!memory) fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  let raw: Database.Database;
  try {
    raw = new Database(file);
  } catch (e) {
    throw new StoreOpenError(`Không mở được DB tại ${file}: ${(e as Error).message}`, { cause: e });
  }
  try {
    applyPragmas(raw, memory);
  } catch (e) {
    raw.close();
    throw e;
  }
  return wrap(raw);
}

function applyPragmas(raw: Database.Database, memory: boolean): void {
  const mode = raw.pragma('journal_mode = WAL', { simple: true });
  if (!memory && String(mode).toLowerCase() !== 'wal') {
    throw new StoreOpenError(`Không bật được WAL (journal_mode=${String(mode)})`);
  }
  raw.pragma('foreign_keys = ON');
  raw.pragma(`busy_timeout = ${BUSY_TIMEOUT_MS}`);
  raw.pragma('synchronous = FULL');
  if (raw.pragma('foreign_keys', { simple: true }) !== 1) {
    throw new StoreOpenError('Không bật được foreign_keys');
  }
}

function wrap(raw: Database.Database): Db {
  return {
    exec: (sql) => void raw.exec(sql),
    prepare: (sql) => raw.prepare(sql) as unknown as DbStatement,
    // BEGIN IMMEDIATE … COMMIT; lỗi → ROLLBACK và ném lại. Gọi lồng → SAVEPOINT (better-sqlite3).
    // `fn` phải đồng bộ: trả Promise → better-sqlite3 ném lỗi (INV-03 cần transaction đồng bộ).
    tx: (fn) => raw.transaction(fn).immediate(),
    close: () => void raw.close(),
  };
}
