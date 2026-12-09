// Interface DB hẹp mà kernel dùng (ADR-005 §2). Chỉ `adapters/store` cài đặt (better-sqlite3); kernel không biết driver.
// Giữ đúng chữ ký này: luồng store (N-b) cài theo nó; đổi = PR contracts riêng.

export interface DbStatement {
  run(...params: unknown[]): { changes: number; lastInsertRowid: number | bigint };
  get<T = unknown>(...params: unknown[]): T | undefined;
  all<T = unknown>(...params: unknown[]): T[];
  iterate<T = unknown>(...params: unknown[]): IterableIterator<T>;
}

export interface Db {
  exec(sql: string): void;
  prepare(sql: string): DbStatement;
  /** Transaction `BEGIN IMMEDIATE` (ADR-005); `fn` ném lỗi → rollback và ném lại. */
  tx<T>(fn: () => T): T;
  close(): void;
}
