// T-16-38: một engine mỗi thư mục dữ liệu — engine thứ hai bị từ chối TRƯỚC `recover()`, session của engine đầu không đổi.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MEMORY_DB } from '@aidev/adapter-store';
import { type Engine, startEngine } from '../src/engine.ts';

const dirs: string[] = [];
const engines: Engine[] = [];
const home = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev mot engine '));
  dirs.push(d);
  return d;
};
const open = (aidevHome: string, extra: { dbFile?: string } = {}) => {
  const e = startEngine({ aidevHome, keyring: null, lockWaitMs: 50, ...extra });
  engines.push(e);
  return e;
};
afterEach(() => {
  engines.splice(0).forEach((e) => e.close());
  dirs.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
});

describe('một engine mỗi AIDEV_HOME (T-16-38)', () => {
  it('AC-16-18: engine thứ hai trên cùng thư mục → engine_already_running, session running và lease của engine đầu còn nguyên', () => {
    const dir = home();
    const { db } = open(dir).services;
    // Chỉ cần dòng session / lease để thấy `recover()` không chạy; tắt khoá ngoại vì không dựng project, snapshot.
    db.exec('PRAGMA foreign_keys = OFF');
    const cols = db.prepare("SELECT name, type, \"notnull\" AS nn, dflt_value AS d FROM pragma_table_info('sessions')").all<{ name: string; type: string; nn: number; d: string | null }>();
    const need = cols.filter((c) => c.nn === 1 && c.d === null || c.name === 'id' || c.name === 'state');
    const value = (c: { name: string; type: string }) => (c.name === 'id' ? 's1' : c.name === 'state' ? 'running' : /INT|REAL/i.test(c.type) ? 1 : '{}');
    db.prepare(`INSERT INTO sessions (${need.map((c) => c.name).join(', ')}) VALUES (${need.map(() => '?').join(', ')})`).run(...need.map(value));
    db.prepare('INSERT INTO leases (session_id, executor_id, acquired_at) VALUES (?, ?, ?)').run('s1', 'engine-dau', 1);

    expect(() => open(dir)).toThrow(expect.objectContaining({ code: 'engine_already_running' }));
    expect(db.prepare("SELECT state FROM sessions WHERE id = 's1'").get()).toEqual({ state: 'running' });
    expect(db.prepare('SELECT executor_id AS e FROM leases').all()).toEqual([{ e: 'engine-dau' }]);
  });

  it('AC-16-18: engine đầu đóng → mở lại được; mở lỗi cũng nhả khoá', () => {
    const dir = home();
    open(dir).close();
    expect(() => startEngine({ aidevHome: dir, keyring: null, lockWaitMs: 50, registrars: [() => { throw new Error('hỏng'); }] })).toThrow('hỏng');
    open(dir);
  });

  it('không mở được DB → nhả khoá ngay, sửa xong mở lại được', () => {
    const dir = home();
    const db = path.join(dir, 'aidev.db');
    fs.mkdirSync(db);
    expect(() => open(dir)).toThrow(expect.objectContaining({ code: expect.not.stringMatching('engine_already_running') as string }));
    fs.rmdirSync(db);
    open(dir);
  });

  it('DB trong bộ nhớ (test) không dùng chung dữ liệu → không khoá, không tạo file', () => {
    const dir = home();
    open(dir, { dbFile: MEMORY_DB });
    open(dir, { dbFile: MEMORY_DB });
    expect(fs.existsSync(path.join(dir, 'engine.lock'))).toBe(false);
  });
});
