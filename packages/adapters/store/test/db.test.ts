import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { MEMORY_DB, PACKAGE_NAME, StoreOpenError, openDb, type Db } from '../src/index.ts';
import { tempDbPath } from './helpers.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

function open(): { db: Db; file: string } {
  const t = tempDbPath();
  const db = openDb(t.file);
  cleanups.push(t.cleanup);
  cleanups.push(() => db.close());
  return { db, file: t.file };
}

const pragma = (db: Db, name: string, column = name): unknown =>
  db.prepare(`PRAGMA ${name}`).get<Record<string, unknown>>()?.[column];

describe('@aidev/adapter-store openDb (ADR-005)', () => {
  it('exposes its package name', () => {
    expect(PACKAGE_NAME).toBe('@aidev/adapter-store');
  });

  it('mở DB ở đường dẫn có khoảng trắng + Unicode, tự tạo thư mục cha', () => {
    const { db, file } = open();
    db.exec('CREATE TABLE t (x TEXT)');
    db.prepare('INSERT INTO t VALUES (?)').run('xin chào');
    expect(fs.existsSync(file)).toBe(true);
    expect(db.prepare('SELECT x FROM t').get<{ x: string }>()).toEqual({ x: 'xin chào' });
  });

  it('bật WAL, foreign_keys=ON, synchronous=FULL, busy_timeout=5000', () => {
    const { db } = open();
    expect(pragma(db, 'journal_mode')).toBe('wal');
    expect(pragma(db, 'foreign_keys')).toBe(1);
    expect(pragma(db, 'synchronous')).toBe(2);
    expect(pragma(db, 'busy_timeout', 'timeout')).toBe(5000);
  });

  it('foreign_keys thật sự được ép', () => {
    const { db } = open();
    db.exec('CREATE TABLE p (id TEXT PRIMARY KEY); CREATE TABLE c (pid TEXT NOT NULL REFERENCES p(id))');
    expect(() => db.prepare('INSERT INTO c VALUES (?)').run('không-có')).toThrow(/FOREIGN KEY/);
  });

  it('INV-03: tx commit cả khối, lỗi → rollback cả khối', () => {
    const { db } = open();
    db.exec('CREATE TABLE s (id INTEGER PRIMARY KEY, state TEXT); CREATE TABLE e (sid INTEGER, type TEXT)');
    db.tx(() => {
      db.prepare('INSERT INTO s VALUES (1, ?)').run('queued');
      db.prepare('INSERT INTO e VALUES (1, ?)').run('session_created');
    });
    expect(() =>
      db.tx(() => {
        db.prepare('UPDATE s SET state = ? WHERE id = 1').run('running');
        db.prepare('INSERT INTO e VALUES (1, ?)').run('session_started');
        throw new Error('hỏng giữa chừng');
      }),
    ).toThrow('hỏng giữa chừng');
    expect(db.prepare('SELECT state FROM s').get()).toEqual({ state: 'queued' });
    expect(db.prepare('SELECT count(*) AS n FROM e').get()).toEqual({ n: 1 });
  });

  it('tx trả giá trị của fn; tx lồng dùng savepoint (lỗi trong chỉ rollback phần trong)', () => {
    const { db } = open();
    db.exec('CREATE TABLE t (x INTEGER)');
    const out = db.tx(() => {
      db.prepare('INSERT INTO t VALUES (1)').run();
      try {
        db.tx(() => {
          db.prepare('INSERT INTO t VALUES (2)').run();
          throw new Error('trong');
        });
      } catch {
        /* bỏ qua: chỉ phần trong rollback */
      }
      return 'ok';
    });
    expect(out).toBe('ok');
    expect(db.prepare('SELECT x FROM t').all()).toEqual([{ x: 1 }]);
  });

  it('INV-03: tx không nhận hàm async (transaction phải đồng bộ)', () => {
    const { db } = open();
    expect(() => db.tx(async () => 1)).toThrow();
  });

  it('tx dùng BEGIN IMMEDIATE: giữ khoá ghi ngay cả khi chưa ghi', () => {
    const { db, file } = open();
    db.exec('CREATE TABLE t (x INTEGER)');
    const other = openDb(file);
    cleanups.push(() => other.close());
    other.exec('PRAGMA busy_timeout = 0');
    db.tx(() => {
      db.prepare('SELECT count(*) FROM t').get();
      expect(() => other.exec('BEGIN IMMEDIATE')).toThrow(/locked|busy/i);
    });
    other.exec('BEGIN IMMEDIATE');
    other.exec('ROLLBACK');
  });

  it('iterate đọc theo dòng', () => {
    const { db } = open();
    db.exec('CREATE TABLE t (x INTEGER); INSERT INTO t VALUES (1), (2), (3)');
    expect([...db.prepare('SELECT x FROM t ORDER BY x').iterate<{ x: number }>()].map((r) => r.x)).toEqual([1, 2, 3]);
  });

  it('mở được :memory: (cho test kernel), foreign_keys vẫn bật', () => {
    const db = openDb(MEMORY_DB);
    cleanups.push(() => db.close());
    expect(pragma(db, 'foreign_keys')).toBe(1);
  });

  it('đường dẫn là thư mục → StoreOpenError rõ ràng', () => {
    const t = tempDbPath();
    cleanups.push(t.cleanup);
    fs.mkdirSync(t.file, { recursive: true });
    expect(() => openDb(t.file)).toThrow(StoreOpenError);
  });
});
