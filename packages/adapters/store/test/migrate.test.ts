import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import {
  SchemaMetaError,
  SchemaTooNewError,
  migrate,
  openDb,
  openStore,
  schemaVersion,
  type Db,
  type Migration,
} from '../src/index.ts';
import { tempDbPath } from './helpers.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

function temp(): string {
  const t = tempDbPath();
  cleanups.push(t.cleanup);
  return t.file;
}

function track(db: Db): Db {
  cleanups.push(() => db.close());
  return db;
}

const M: Migration[] = [
  { version: 1, name: 'a', sql: 'CREATE TABLE a (id INTEGER PRIMARY KEY)' },
  { version: 2, name: 'b', sql: 'CREATE TABLE b (id INTEGER PRIMARY KEY, a_id INTEGER REFERENCES a(id))' },
];
const tables = (db: Db): string[] =>
  db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all<{ name: string }>()
    .map((r) => r.name);

describe('migration runner (02 §10.2)', () => {
  it('DB rỗng → chạy mọi migration theo thứ tự, ghi schema_meta', () => {
    const db = track(openDb(temp()));
    expect(schemaVersion(db)).toBe(0);
    expect(migrate(db, M)).toEqual({ from: 0, to: 2, applied: [1, 2] });
    expect(tables(db)).toEqual(['a', 'b', 'schema_meta']);
    expect(db.prepare('SELECT version FROM schema_meta').all()).toEqual([{ version: 2 }]);
  });

  it('chạy lại là idempotent (không áp lại), mở lại file vẫn giữ version', () => {
    const file = temp();
    const db = openDb(file);
    migrate(db, M);
    expect(migrate(db, M)).toEqual({ from: 2, to: 2, applied: [] });
    db.close();
    const again = track(openStore(file, M));
    expect(schemaVersion(again)).toBe(2);
  });

  it('chỉ áp phần migration mới khi app lên bản', () => {
    const db = track(openDb(temp()));
    migrate(db, M.slice(0, 1));
    expect(migrate(db, M)).toEqual({ from: 1, to: 2, applied: [2] });
  });

  it('mỗi migration một transaction: migration lỗi rollback trọn, migration trước giữ nguyên', () => {
    const db = track(openDb(temp()));
    const bad: Migration[] = [M[0] as Migration, { version: 2, name: 'hỏng', sql: 'CREATE TABLE c (x); SELECT * FROM khong_co' }];
    expect(() => migrate(db, bad)).toThrow(/khong_co/);
    expect(schemaVersion(db)).toBe(1);
    expect(tables(db)).toEqual(['a', 'schema_meta']);
  });

  it('DB có version lớn hơn app → từ chối mở với lỗi rõ, không sửa DB, đóng file', () => {
    const file = temp();
    const db = openDb(file);
    migrate(db, M);
    db.close();
    let err: unknown;
    try {
      openStore(file, M.slice(0, 1));
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(SchemaTooNewError);
    expect(err).toMatchObject({ code: 'store_schema_too_new', dbVersion: 2, appVersion: 1 });
    expect((err as Error).message).toMatch(/mới hơn/);
    // openStore đã đóng DB → xoá được file trên Windows.
    fs.rmSync(file);
    fs.rmSync(`${file}-wal`, { force: true });
    fs.rmSync(`${file}-shm`, { force: true });
    expect(fs.existsSync(file)).toBe(false);
  });

  it('danh sách migration không liên tiếp → lỗi lập trình', () => {
    const db = track(openDb(temp()));
    expect(() => migrate(db, [M[1] as Migration])).toThrow(/version 2, cần 1/);
  });

  it('schema_meta hỏng (nhiều dòng) → SchemaMetaError', () => {
    const db = track(openDb(temp()));
    db.exec('CREATE TABLE schema_meta (version INTEGER NOT NULL); INSERT INTO schema_meta VALUES (1), (2)');
    expect(() => migrate(db, M)).toThrow(SchemaMetaError);
  });

  it('schema_meta rỗng được coi là version 0', () => {
    const db = track(openDb(temp()));
    db.exec('CREATE TABLE schema_meta (version INTEGER NOT NULL)');
    expect(migrate(db, M).applied).toEqual([1, 2]);
  });
});
