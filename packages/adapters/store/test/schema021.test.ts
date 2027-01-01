// Migration 021 (T-15-40; F15 R47): token của lượt "Nhờ AI gom nhóm". Chạy trên dữ liệu có sẵn.
import { afterEach, expect, it } from 'vitest';
import { MIGRATIONS, openStore, schemaVersion } from '../src/index.ts';
import { tempDbPath } from './helpers.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

it('nâng DB version 20 có dữ liệu: dòng cũ giữ nguyên; bảng mới chỉ có số đếm và mã, và phải thuộc một project có thật', () => {
  const t = tempDbPath('aidev.db');
  cleanups.push(t.cleanup);
  const old = openStore(t.file, MIGRATIONS.slice(0, 20));
  old.exec(`INSERT INTO projects (id, name, path, created_at) VALUES ('p', 'Dự án', '/x', 1);
    INSERT INTO memory_notes (id, project_id, origin, note_json, state, rev, created_at) VALUES ('n1', 'p', 'agent', '{}', 'open', 1, 1);`);
  const before = old.prepare('SELECT * FROM memory_notes').all();
  old.close();
  const db = openStore(t.file, MIGRATIONS.slice(0, 21));
  cleanups.push(() => db.close());
  expect(schemaVersion(db)).toBe(21);
  expect(db.prepare('SELECT * FROM memory_notes').all()).toEqual(before);
  expect([db.prepare('PRAGMA foreign_key_check').all(), db.prepare('PRAGMA integrity_check').all()]).toEqual([[], [{ integrity_check: 'ok' }]]);
  const add = db.prepare("INSERT INTO memory_group_runs VALUES (?, ?, 'claude', 'm', 1, 2, 3, 4, NULL, 5)");
  add.run('r1', 'p');
  expect(() => add.run('r2', 'không có')).toThrow(/FOREIGN KEY/);
  expect(db.prepare('PRAGMA table_info(memory_group_runs)').all<{ name: string }>().map((c) => c.name))
    .toEqual(['id', 'project_id', 'provider', 'model', 'input_tokens', 'output_tokens', 'cache_read', 'cache_write', 'error_code', 'created_at']);
});
