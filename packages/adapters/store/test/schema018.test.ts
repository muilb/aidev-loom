// Migration 018 (T-05-55, F05 R14): trạng thái của kit đi qua AI.
import { afterEach, expect, it } from 'vitest';
import { MIGRATIONS, openStore } from '../src/index.ts';
import { tempDbPath } from './helpers.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

it('nâng cấp DB version 17: chat cũ còn nguyên; mỗi danh sách một dòng, gắn với chat có thật', () => {
  const t = tempDbPath();
  cleanups.push(t.cleanup);
  const v17 = openStore(t.file, MIGRATIONS.slice(0, 17));
  v17.exec(`INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('h', '{}', 1);
    INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, created_at, updated_at) VALUES ('s1', 1, 'h', 'cũ', '{}', 'waiting', 1, 1)`);
  v17.close();
  const db = openStore(t.file);
  cleanups.push(() => db.close());
  const add = (session: string, turn: number) => db.prepare("INSERT INTO workflow_kits VALUES (?, 'r1', ?, '[]', '[]', 1, 1)").run(session, turn);
  add('s1', 0);
  add('s1', 1);
  expect(() => add('s1', 1)).toThrow(/UNIQUE/);
  expect(() => add('s1', -1)).toThrow(/CHECK/);
  expect(() => add('s2', 0)).toThrow(/FOREIGN KEY/);
  expect(db.prepare('SELECT title FROM sessions').all()).toEqual([{ title: 'cũ' }]);
});
