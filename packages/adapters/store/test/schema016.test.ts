// Migration 016 (T-18-12, F18 R19): lúc lưu trữ của session.
import { afterEach, expect, it } from 'vitest';
import { LATEST_SCHEMA_VERSION, MIGRATIONS, openStore, schemaVersion } from '../src/index.ts';
import { tempDbPath } from './helpers.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

it('nâng cấp DB version 15: session đã lưu trữ lấy lúc nâng cấp, session khác để trống', () => {
  const t = tempDbPath();
  cleanups.push(t.cleanup);
  const v15 = openStore(t.file, MIGRATIONS.slice(0, 15));
  v15.exec(`INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('w1', '{}', 1);
    INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, archived, created_at, updated_at, ended_at)
    VALUES ('s1', 1, 'w1', 'a', '{}', 'succeeded', 1, 1, 1, 5), ('s2', 2, 'w1', 'b', '{}', 'succeeded', 0, 1, 1, 5);`);
  v15.close();
  const before = Date.now();
  const db = openStore(t.file);
  cleanups.push(() => db.close());
  expect(schemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);
  const [old, open] = db.prepare('SELECT archived_at AS at, ended_at AS ended FROM sessions ORDER BY seq').all<{ at: number | null; ended: number }>();
  expect(old?.at).toBeGreaterThanOrEqual(before); // không sớm hơn lúc nâng cấp
  expect(old?.at).toBeLessThanOrEqual(Date.now() + 1000);
  expect([old?.ended, open]).toEqual([5, { at: null, ended: 5 }]);
});
