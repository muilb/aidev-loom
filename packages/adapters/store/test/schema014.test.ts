// Migration 014 (T-10-41, F17 R23): lần nhận nhớ commit cuối của PR lúc nhận.
import { afterEach, expect, it } from 'vitest';
import { LATEST_SCHEMA_VERSION, MIGRATIONS, openStore, schemaVersion } from '../src/index.ts';
import { tempDbPath } from './helpers.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

it('nâng cấp DB version 13: lần nhận cũ còn nguyên, chưa có commit cuối', () => {
  const t = tempDbPath();
  cleanups.push(t.cleanup);
  const v13 = openStore(t.file, MIGRATIONS.slice(0, 13));
  v13.exec(`INSERT INTO projects (id, name, path, settings_json, created_at) VALUES ('p1', 'web-shop', 'C:/repo', '{}', 1);
    INSERT INTO board_accept (card_id, project_id, content_hash, workflow_source, workflow_hash, mode, accepted_at) VALUES ('c1', 'p1', 'h', 'project', 'w', 'normal', 5);`);
  v13.close();
  const db = openStore(t.file);
  cleanups.push(() => db.close());
  expect(schemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);
  expect(db.prepare('SELECT card_id AS card, accepted_at AS at, pr_target AS target, pr_head AS head FROM board_accept').all()).toEqual([{ card: 'c1', at: 5, target: null, head: null }]);
});
