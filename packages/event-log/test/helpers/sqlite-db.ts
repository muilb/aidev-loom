// Db (contracts) cho test bằng `node:sqlite` — `event-log` và `kernel` không được import adapters/store (01 §3.1).
// Bảng `events` chép đúng migration 001 (cột, trigger chỉ-ghi-thêm); test tích hợp với migration thật nằm ở engine-host.
import { DatabaseSync } from 'node:sqlite';
import type { Db, DbStatement } from '@aidev/contracts';

const DDL = `
CREATE TABLE sessions (id TEXT PRIMARY KEY, state TEXT NOT NULL);
CREATE TABLE events (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  ts           INTEGER NOT NULL,
  session_id   TEXT REFERENCES sessions(id),
  type         TEXT NOT NULL,
  actor        TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  key_id       TEXT NOT NULL,
  hash_prev    TEXT NOT NULL,
  hash         TEXT NOT NULL,
  mac          TEXT NOT NULL
);
CREATE TRIGGER events_no_update BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT, 'cấm UPDATE'); END;
CREATE TRIGGER events_no_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT, 'cấm DELETE'); END;
`;

export interface TestDb extends Db {
  raw: DatabaseSync;
}

export function openTestDb(): TestDb {
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys = ON');
  raw.exec(DDL);
  let depth = 0;
  return {
    raw,
    exec: (sql) => void raw.exec(sql),
    prepare: (sql) => raw.prepare(sql) as unknown as DbStatement,
    tx<T>(fn: () => T): T {
      const sp = `sp${depth}`;
      raw.exec(depth === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${sp}`);
      depth++;
      try {
        const r = fn();
        depth--;
        raw.exec(depth === 0 ? 'COMMIT' : `RELEASE ${sp}`);
        return r;
      } catch (err) {
        depth--;
        raw.exec(depth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${sp}; RELEASE ${sp}`);
        throw err;
      }
    },
    close: () => raw.close(),
  };
}

/** Sửa dòng bất chấp trigger — giả lập kẻ sửa DB trực tiếp. */
export function tamper(db: TestDb, sql: string, ...params: (string | number)[]): void {
  db.raw.exec('DROP TRIGGER events_no_update');
  db.raw.prepare(sql).run(...params);
}
