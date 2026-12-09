// Spike S5 — lớp mỏng chung cho hai driver SQLite để đo cùng một kịch bản.
// Không phải thiết kế store của kernel; chỉ đủ để so sánh `better-sqlite3` và `node:sqlite`.

export type DriverName = 'better-sqlite3' | 'node:sqlite';
export type SqlValue = string | number | bigint | null | Uint8Array;

export interface Stmt {
  run(...params: SqlValue[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  get(...params: SqlValue[]): Record<string, unknown> | undefined;
  all(...params: SqlValue[]): Record<string, unknown>[];
  iterate(...params: SqlValue[]): IterableIterator<Record<string, unknown>>;
}

export interface Db {
  readonly driver: DriverName;
  exec(sql: string): void;
  prepare(sql: string): Stmt;
  /** Chạy `fn` trong BEGIN IMMEDIATE … COMMIT; lỗi → ROLLBACK và ném lại. */
  tx<T>(fn: () => T): T;
  close(): void;
}

export interface Driver {
  readonly name: DriverName;
  /** Phiên bản SQLite nhúng trong driver. */
  sqliteVersion(): string;
  open(file: string): Db;
}

/** Nạp driver theo tên (import động để đo riêng thời gian nạp và không kéo cảnh báo của driver kia). */
export async function loadDriver(name: DriverName): Promise<Driver> {
  return name === 'better-sqlite3' ? loadBetterSqlite3() : loadNodeSqlite();
}

async function loadBetterSqlite3(): Promise<Driver> {
  const { default: Database } = await import('better-sqlite3');
  const open = (file: string): Db => {
    const raw = new Database(file);
    return {
      driver: 'better-sqlite3',
      exec: (sql) => void raw.exec(sql),
      prepare: (sql) => raw.prepare(sql) as unknown as Stmt,
      tx: (fn) => raw.transaction(fn).immediate(),
      close: () => raw.close(),
    };
  };
  return {
    name: 'better-sqlite3',
    sqliteVersion: () => {
      const db = new Database(':memory:');
      const row = db.prepare('select sqlite_version() as v').get() as { v: string };
      db.close();
      return row.v;
    },
    open,
  };
}

async function loadNodeSqlite(): Promise<Driver> {
  const { DatabaseSync } = await import('node:sqlite');
  const open = (file: string): Db => {
    const raw = new DatabaseSync(file);
    // node:sqlite không có helper transaction → tự viết (không hỗ trợ lồng; đủ cho spike).
    const tx = <T>(fn: () => T): T => {
      raw.exec('BEGIN IMMEDIATE');
      try {
        const out = fn();
        raw.exec('COMMIT');
        return out;
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    };
    return {
      driver: 'node:sqlite',
      exec: (sql) => raw.exec(sql),
      prepare: (sql) => raw.prepare(sql) as unknown as Stmt,
      tx,
      close: () => raw.close(),
    };
  };
  return {
    name: 'node:sqlite',
    sqliteVersion: () => {
      const db = new DatabaseSync(':memory:');
      const row = db.prepare('select sqlite_version() as v').get() as { v: string };
      db.close();
      return row.v;
    },
    open,
  };
}
