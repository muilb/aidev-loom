// Spike S5 — kịch bản đo chung cho cả hai driver, chạy được trong Node thuần và trong utilityProcess của Electron.
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import type { Db, Driver } from './driver.ts';
import { runFts } from './fts.ts';

export interface BenchOptions {
  /** Thư mục chứa DB (có khoảng trắng + Unicode — NFR-08). */
  dir: string;
  /** Số dòng cho insert/đọc khối (10k–100k). */
  rows: number;
  /** Số transaction nhỏ (UPDATE state + INSERT event) cần đo. */
  txCount: number;
}

export interface BenchResult {
  driver: string;
  sqliteVersion: string;
  dbPath: string;
  openColdMs: number;
  openWarmMs: number;
  journalMode: unknown;
  foreignKeys: unknown;
  foreignKeyEnforced: boolean;
  appendOnlyTrigger: boolean;
  rollbackOk: boolean;
  txAvgMsNormal: number;
  txAvgMsFull: number;
  bulkInsertMs: number;
  bulkInsertRowsPerSec: number;
  fullScanMs: number;
  pagedReadMs: number;
  pages: number;
  fts: ReturnType<typeof runFts>;
  dbFileBytes: number;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, state TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS events(
  id INTEGER PRIMARY KEY, ts TEXT NOT NULL, session_id TEXT REFERENCES sessions(id),
  type TEXT NOT NULL, actor TEXT NOT NULL, payload_json TEXT NOT NULL,
  hash_prev TEXT NOT NULL, hash TEXT NOT NULL, mac TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS events_session ON events(session_id, id);
CREATE TRIGGER IF NOT EXISTS events_no_update BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT, 'events append-only'); END;
CREATE TRIGGER IF NOT EXISTS events_no_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT, 'events append-only'); END;
`;

const HEX64 = 'a'.repeat(64);
const now = (): number => performance.now();
const round = (n: number): number => Math.round(n * 1000) / 1000;

function openConfigured(driver: Driver, file: string): Db {
  const db = driver.open(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
  return db;
}

function pragma(db: Db, name: string): unknown {
  const row = db.prepare(`PRAGMA ${name}`).get();
  return row ? Object.values(row)[0] : undefined;
}

function throws(fn: () => unknown): boolean {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
}

/** INV-03: UPDATE state + INSERT event trong một transaction; trả về ms trung bình mỗi transaction. */
function measureStateTx(db: Db, count: number, sync: 'NORMAL' | 'FULL'): number {
  db.exec(`PRAGMA synchronous = ${sync}`);
  const upd = db.prepare('UPDATE sessions SET state = ?, updated_at = ? WHERE id = ?');
  const ins = db.prepare(
    'INSERT INTO events(ts, session_id, type, actor, payload_json, hash_prev, hash, mac) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const t0 = now();
  for (let i = 0; i < count; i++) {
    const ts = new Date().toISOString();
    db.tx(() => {
      upd.run(i % 2 ? 'running' : 'waiting', ts, 's1');
      ins.run(ts, 's1', 'session_state', 'system', `{"i":${i}}`, HEX64, HEX64, HEX64);
    });
  }
  db.exec('PRAGMA synchronous = NORMAL');
  return round((now() - t0) / count);
}

/** Lỗi giữa transaction → cả state lẫn event cùng rollback (AC-13-07). */
function checkRollback(db: Db): boolean {
  const before = db.prepare('SELECT state FROM sessions WHERE id = ?').get('s1');
  const countBefore = db.prepare('SELECT count(*) AS c FROM events').get();
  const failed = throws(() =>
    db.tx(() => {
      db.prepare('UPDATE sessions SET state = ? WHERE id = ?').run('failed', 's1');
      db.prepare(
        'INSERT INTO events(ts, session_id, type, actor, payload_json, hash_prev, hash, mac) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      ).run('t', 's1', 'session_state', 'system', '{}', HEX64, HEX64, HEX64);
      throw new Error('giả lập lỗi giữa transaction');
    }),
  );
  const after = db.prepare('SELECT state FROM sessions WHERE id = ?').get('s1');
  const countAfter = db.prepare('SELECT count(*) AS c FROM events').get();
  return failed && JSON.stringify(before) === JSON.stringify(after) && countBefore?.['c'] === countAfter?.['c'];
}

function bulkInsert(db: Db, rows: number): number {
  const ins = db.prepare(
    'INSERT INTO events(ts, session_id, type, actor, payload_json, hash_prev, hash, mac) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const t0 = now();
  db.tx(() => {
    for (let i = 0; i < rows; i++) {
      ins.run('2026-12-09T00:00:00.000Z', 's1', 'agent_turn', 'agent:coder', `{"n":${i},"note":"thử nghiệm 日本語"}`, HEX64, HEX64, HEX64);
    }
  });
  return now() - t0;
}

/** Đọc theo trang cursor, limit 500 (INV-11). */
function pagedRead(db: Db): { ms: number; pages: number } {
  const page = db.prepare('SELECT id, ts, type, payload_json FROM events WHERE id > ? ORDER BY id LIMIT 500');
  let cursor = 0;
  let pages = 0;
  const t0 = now();
  for (;;) {
    const rows = page.all(cursor);
    if (rows.length === 0) break;
    pages++;
    cursor = Number(rows[rows.length - 1]?.['id']);
  }
  return { ms: now() - t0, pages };
}

function fullScan(db: Db): number {
  const t0 = now();
  let n = 0;
  for (const row of db.prepare('SELECT id, payload_json FROM events').iterate()) if (row['id'] !== undefined) n++;
  if (n === 0) throw new Error('không đọc được dòng nào');
  return now() - t0;
}

/** Chạy toàn bộ kịch bản cho một driver. Thư mục `dir` bị xoá và tạo lại. */
export function runBench(driver: Driver, opts: BenchOptions): BenchResult {
  fs.rmSync(opts.dir, { recursive: true, force: true });
  fs.mkdirSync(opts.dir, { recursive: true });
  const file = path.join(opts.dir, 'aidev.db');

  let t0 = now();
  const cold = openConfigured(driver, file);
  cold.exec(SCHEMA);
  const openColdMs = now() - t0;
  cold.prepare('INSERT INTO sessions(id, state, updated_at) VALUES (?, ?, ?)').run('s1', 'queued', 't');
  cold.close();

  t0 = now();
  const db = openConfigured(driver, file);
  const openWarmMs = now() - t0;

  const foreignKeyEnforced = throws(() =>
    db.prepare('INSERT INTO events(ts, session_id, type, actor, payload_json, hash_prev, hash, mac) VALUES (?,?,?,?,?,?,?,?)')
      .run('t', 'khong-ton-tai', 'x', 'system', '{}', HEX64, HEX64, HEX64),
  );
  const txAvgMsNormal = measureStateTx(db, opts.txCount, 'NORMAL');
  const txAvgMsFull = measureStateTx(db, Math.max(1, Math.floor(opts.txCount / 5)), 'FULL');
  const rollbackOk = checkRollback(db);
  const appendOnlyTrigger = throws(() => db.exec("UPDATE events SET type = 'x' WHERE id = 1"));
  const bulkInsertMs = bulkInsert(db, opts.rows);
  const fullScanMs = fullScan(db);
  const paged = pagedRead(db);
  const fts = runFts(db);
  const result: BenchResult = {
    driver: driver.name,
    sqliteVersion: driver.sqliteVersion(),
    dbPath: file,
    openColdMs: round(openColdMs),
    openWarmMs: round(openWarmMs),
    journalMode: pragma(db, 'journal_mode'),
    foreignKeys: pragma(db, 'foreign_keys'),
    foreignKeyEnforced,
    appendOnlyTrigger,
    rollbackOk,
    txAvgMsNormal,
    txAvgMsFull,
    bulkInsertMs: round(bulkInsertMs),
    bulkInsertRowsPerSec: Math.round(opts.rows / (bulkInsertMs / 1000)),
    fullScanMs: round(fullScanMs),
    pagedReadMs: round(paged.ms),
    pages: paged.pages,
    fts,
    dbFileBytes: 0,
  };
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  db.close();
  result.dbFileBytes = fs.statSync(file).size;
  return result;
}
