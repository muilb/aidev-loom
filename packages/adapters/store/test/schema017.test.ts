// Migration 017 (T-10-64, F10 R23): mỗi lần bấm "Đăng lên PR" một dòng.
import { afterEach, expect, it } from 'vitest';
import { MIGRATIONS, openStore } from '../src/index.ts';
import { tempDbPath } from './helpers.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

it('nâng cấp DB version 16: session cũ còn nguyên; mỗi session một lần đang gửi, có link đúng khi đã đăng', () => {
  const t = tempDbPath();
  cleanups.push(t.cleanup);
  const v16 = openStore(t.file, MIGRATIONS.slice(0, 16));
  v16.exec(`INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('h', '{}', 1);
    INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, created_at, updated_at) VALUES ('s1', 1, 'h', 'cũ', '{}', 'succeeded', 1, 1)`);
  v16.close();
  const db = openStore(t.file);
  cleanups.push(() => db.close());
  const add = (id: string, state: string, url: string | null = null, session = 's1') =>
    db.prepare("INSERT INTO pr_review_posts (id, session_id, pr_url, account, state, review_url, finding_ids_json, created_at, updated_at) VALUES (?, ?, 'u', 'an', ?, ?, '[]', 1, 1)").run(id, session, state, url);
  add('a', 'sending');
  add('b', 'posted', 'link');
  add('c', 'failed');
  expect(() => add('d', 'sending')).toThrow(/UNIQUE/);
  expect(() => add('d', 'posted')).toThrow(/CHECK/);
  expect(() => add('d', 'unknown', 'link')).toThrow(/CHECK/);
  expect(() => add('d', 'lạ')).toThrow(/CHECK/);
  expect(() => add('d', 'failed', null, 's2')).toThrow(/FOREIGN KEY/);
  expect(db.prepare('SELECT title FROM sessions').all()).toEqual([{ title: 'cũ' }]);
});
