// Migration 013 (T-17-77, F17 R37): bản nháp kế hoạch sprint trên máy người lập.
import { afterEach, expect, it } from 'vitest';
import { MIGRATIONS, openStore } from '../src/index.ts';
import { tempDbPath } from './helpers.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

it('nâng cấp DB version 12: dữ liệu cũ còn nguyên; mỗi project một bản nháp, chỉ của project có trong app', () => {
  const t = tempDbPath();
  cleanups.push(t.cleanup);
  const v12 = openStore(t.file, MIGRATIONS.slice(0, 12));
  v12.exec("INSERT INTO projects (id, name, path, settings_json, created_at) VALUES ('p1', 'web-shop', 'C:/repo', '{}', 1)");
  v12.close();
  const db = openStore(t.file);
  cleanups.push(() => db.close());
  const add = (project: string) => db.prepare("INSERT INTO board_plan (project_id, rev, plan_json, updated_at) VALUES (?, 1, '{}', 1)").run(project);
  add('p1');
  expect(() => add('p1')).toThrow(/UNIQUE/);
  expect(() => add('p2')).toThrow(/FOREIGN KEY/);
  expect(db.prepare('SELECT p.name, b.rev, b.send_json AS send FROM board_plan b JOIN projects p ON p.id = b.project_id').all()).toEqual([{ name: 'web-shop', rev: 1, send: null }]);
});

it('không còn migration giữ chỗ: 011 (F10) và 012 (F07) phải là bản thật trước khi gộp', () => {
  expect(MIGRATIONS.filter((m) => m.sql.trim() === '').map((m) => m.name)).toEqual([]);
});
