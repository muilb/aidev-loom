// T-16-73, F16 R32: chép `aidev.db` trước khi nâng cấu trúc.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LATEST_SCHEMA_VERSION, MIGRATIONS, copyBeforeUpgrade, openStore, schemaVersion, type UpgradeCopyOptions } from '../src/index.ts';
import { tempDbPath } from './helpers.ts';

const T0 = Date.parse('2027-01-01T03:52:03Z');
const DAY = 24 * 60 * 60 * 1000;
let t: ReturnType<typeof tempDbPath>;
let dir: string;
const closers: (() => void)[] = [];
beforeEach(() => {
  t = tempDbPath('aidev.db');
  dir = path.join(path.dirname(t.file), 'backup');
});
afterEach(() => {
  while (closers.length) closers.pop()?.();
  t.cleanup();
});

const copies = (): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []);
const copy = (over: Partial<UpgradeCopyOptions> = {}) =>
  copyBeforeUpgrade({ file: t.file, dir, now: T0, onError: (e) => { throw e; }, ...over });
const atVersion = (n: number): void => openStore(t.file, MIGRATIONS.slice(0, n)).close();
const memory = (db: ReturnType<typeof openStore>) =>
  db.prepare("SELECT u.id FROM memory_fts f JOIN memory_units u ON u.rowid = f.rowid WHERE memory_fts MATCH 'token'").all();

it('AC-16-30: chưa có dữ liệu, hoặc cấu trúc đã mới nhất → không chép, không báo bắt đầu chép', async () => {
  const onStart = vi.fn();
  expect(await copy({ onStart })).toBe('none');
  expect(fs.existsSync(t.file)).toBe(false);
  openStore(t.file).close();
  expect([await copy({ onStart }), copies(), onStart.mock.calls.length]).toEqual(['none', [], 0]);
});

it('F16 R32: cần chép → báo bắt đầu chép đúng một lần, trước khi có file nào trong thư mục chép', async () => {
  atVersion(16);
  const seen: string[][] = [];
  expect(await copy({ onStart: () => void seen.push(copies()) })).toBe('made');
  expect([seen, copies()]).toEqual([[[]], [expect.stringMatching(/^aidev-v16-.*Z\.db$/)]]);
});

it('F16 R32: chép chờ bước báo xong mới bắt đầu', async () => {
  atVersion(16);
  const seen: string[][] = [];
  const onStart = () => new Promise<void>((done) => setTimeout(() => (seen.push(copies()), done()), 20));
  expect(await copy({ onStart })).toBe('made');
  expect(seen).toEqual([[]]);
});

it('F16 R32: bước báo bắt đầu chép hỏng → vẫn chép bản sao rồi mới nâng, lỗi chỉ ghi lại', async () => {
  atVersion(16);
  const errors: unknown[] = [];
  const result = await copy({ onStart: () => { throw new Error('không gửi được tin'); }, onError: (e) => void errors.push(e) });
  expect([result, copies(), errors]).toEqual(['made', [expect.stringMatching(/^aidev-v16-.*Z\.db$/)], [new Error('không gửi được tin')]]);
  const db = openStore(t.file);
  closers.push(() => db.close());
  expect(schemaVersion(db as never)).toBe(LATEST_SCHEMA_VERSION);
});

it('AC-16-30: cấu trúc 16 có dữ liệu chưa gộp vào file chính → bản chép đủ dữ liệu; nâng xong, thay bằng bản chép thì bản cũ mở được và bản mới nâng lại được', async () => {
  const live = openStore(t.file, MIGRATIONS.slice(0, 16));
  closers.push(() => live.close());
  live.exec('PRAGMA wal_autocheckpoint = 0');
  live.exec("INSERT INTO projects (id, name, path, created_at) VALUES ('p', 'Dự án', '/x', 1)");
  // Mục đầu bị xoá nên `rowid` có lỗ: bản chép phải giữ nguyên số, không thì tìm memory ra nhầm mục.
  const unit = live.prepare("INSERT INTO memory_units (project_id, source, version, id, tier, scope, kind, title, summary, status) VALUES ('p', 'team', 'v', ?, 'semantic', 'team', 'pitfall', ?, 's', 'active')");
  const fts = live.prepare("INSERT INTO memory_fts (rowid, title, summary, body, tags) VALUES (?, ?, '', '', '')");
  for (const [id, title] of [['a', 'bỏ đi'], ['b', 'refresh token']] as const) fts.run(unit.run(id, title).lastInsertRowid, title);
  live.exec("DELETE FROM memory_fts WHERE rowid = 1; DELETE FROM memory_units WHERE id = 'a'");
  expect(fs.statSync(`${t.file}-wal`).size).toBeGreaterThan(0);

  expect(await copy()).toBe('made');
  expect(copies()).toEqual(['aidev-v16-2027-01-01T03-52-03Z.db']);
  closers.pop()?.();
  const upgraded = openStore(t.file);
  expect(schemaVersion(upgraded)).toBe(LATEST_SCHEMA_VERSION);
  upgraded.exec("UPDATE projects SET name = 'sau khi nâng'");
  upgraded.close();
  expect(await copy({ now: T0 + DAY })).toBe('none');

  for (const end of ['', '-wal', '-shm']) fs.rmSync(t.file + end, { force: true });
  fs.copyFileSync(path.join(dir, copies()[0] as string), t.file);
  const old = openStore(t.file, MIGRATIONS.slice(0, 16));
  expect([schemaVersion(old), old.prepare('SELECT name FROM projects').all(), memory(old), old.prepare('PRAGMA integrity_check').all()])
    .toEqual([16, [{ name: 'Dự án' }], [{ id: 'b' }], [{ integrity_check: 'ok' }]]);
  old.close();
  const again = openStore(t.file);
  expect([schemaVersion(again), memory(again)]).toEqual([LATEST_SCHEMA_VERSION, [{ id: 'b' }]]);
  again.close();
});

it.skipIf(process.platform === 'win32')('R32: bản chép có cùng quyền như `aidev.db`', async () => {
  atVersion(16);
  fs.chmodSync(t.file, 0o600);
  await copy();
  expect(fs.statSync(path.join(dir, copies()[0] as string)).mode & 0o777).toBe(0o600);
});

it('AC-16-31: không đủ chỗ, không ghi được thư mục, hoặc chép dở thì hỏng → `failed`, không có file dở, dữ liệu vẫn nâng được', async () => {
  atVersion(16);
  const onError = vi.fn();
  const size = fs.statSync(t.file).size;
  expect([await copy({ onError, free: () => 2 * size - 1 }), copies()]).toEqual(['failed', []]);
  fs.rmdirSync(dir);
  fs.writeFileSync(dir, 'không phải thư mục');
  expect(await copy({ onError, free: () => Infinity })).toBe('failed');
  fs.rmSync(dir);
  // Chỗ của bản chép đã có một thư mục: chép xong mà không đổi được tên.
  fs.mkdirSync(path.join(dir, 'aidev-v16-2027-01-01T03-52-03Z.db', 'x'), { recursive: true });
  expect([await copy({ onError }), copies()]).toEqual(['failed', ['aidev-v16-2027-01-01T03-52-03Z.db']]);
  expect(onError.mock.calls.length).toBeGreaterThanOrEqual(3);
  const db = openStore(t.file);
  expect(schemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);
  db.close();
});

it('AC-16-31: DB hỏng hoặc mới hơn app → để lúc mở DB báo, không chép', async () => {
  atVersion(16);
  expect(await copy({ latest: 15 })).toBe('none');
  fs.writeFileSync(t.file, 'không phải SQLite '.repeat(100));
  expect([await copy(), copies()]).toEqual(['none', []]);
});

it('AC-16-32: nâng dở rồi mở lại nhiều lần → vẫn còn bản của cấu trúc cũ nhất; bốn số cấu trúc → còn số thấp nhất và hai số gần nhất', async () => {
  const versions = (): string[] => copies().map((n) => n.slice(0, 9));
  for (const [i, version] of [13, 13, 14, 14, 14].entries()) {
    atVersion(version);
    await copy({ now: T0 + i * 1000 });
  }
  expect(copies()).toEqual(['aidev-v13-2027-01-01T03-52-04Z.db', 'aidev-v14-2027-01-01T03-52-07Z.db']);
  // Số 13 là bản duy nhất mà app trước lúc nâng mở được.
  atVersion(15);
  await copy({ now: T0 + 10_000 });
  expect(versions()).toEqual(['aidev-v13', 'aidev-v14', 'aidev-v15']);
  atVersion(16);
  await copy({ now: T0 + 11_000 });
  expect(versions()).toEqual(['aidev-v13', 'aidev-v15', 'aidev-v16']);
  await copy({ now: T0 + 30 * DAY + 5000 });
  expect(versions()).toEqual(['aidev-v15', 'aidev-v16']);
});

it('AC-16-32: mở app mà không cần nâng → bỏ bản quá 30 ngày và bản dở dang, không đụng file khác', async () => {
  atVersion(16);
  await copy();
  openStore(t.file).close();
  for (const name of ['aidev-v15-2026-11-01T00-00-00Z.db', 'aidev-v16-2026-12-31T00-00-00Z.db.partial', 'ghi-chu.txt']) fs.writeFileSync(path.join(dir, name), 'x');
  expect(await copy({ now: T0 + 30 * DAY })).toBe('none');
  expect(copies()).toEqual(['aidev-v16-2027-01-01T03-52-03Z.db', 'ghi-chu.txt']);
  await copy({ now: T0 + 30 * DAY + 1000 });
  expect(copies()).toEqual(['ghi-chu.txt']);
});
