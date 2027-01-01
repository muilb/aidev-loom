// Migration 019 (T-10-51, F10 R8b): chỉ mục event PR theo link.
import { afterEach, expect, it } from 'vitest';
import { MIGRATIONS, openStore } from '../src/index.ts';
import { tempDbPath } from './helpers.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

it('nâng cấp DB version 18: event cũ còn nguyên, kể cả dòng hỏng JSON; event mới vẫn ghi được và tìm được theo link', () => {
  const t = tempDbPath();
  cleanups.push(t.cleanup);
  const add = (db: ReturnType<typeof openStore>, type: string, payload: string) =>
    db.prepare("INSERT INTO events (ts, type, actor, payload_json, key_id, hash_prev, hash, mac) VALUES (1, ?, 'system', ?, 'k', 'p', 'h', 'm')").run(type, payload);
  const v18 = openStore(t.file, MIGRATIONS.slice(0, 18));
  add(v18, 'pr_created', '{"url":"a"}');
  add(v18, 'pr_updated', '{hỏng');
  add(v18, 'step_result', '{"url":"a"}');
  v18.close();
  const db = openStore(t.file);
  cleanups.push(() => db.close());
  add(db, 'pr_updated', '{"url":"a"}');
  add(db, 'pr_updated', '{hỏng');
  const found = db.prepare("SELECT id FROM events INDEXED BY events_pr_url WHERE type IN ('pr_created', 'pr_updated') AND json_valid(payload_json) AND json_extract(payload_json, '$.url') = ? ORDER BY id");
  expect(found.all('a')).toEqual([{ id: 1 }, { id: 4 }]);
  expect(db.prepare('SELECT COUNT(*) AS n FROM events').get()).toEqual({ n: 5 });
});
