// Migration 011 (T-10-36, F10 R11–R13; F17 R23): lần đọc PR, góp ý đã giao, nơi sửa lúc nhận thẻ.
import { afterEach, expect, it } from 'vitest';
import { LATEST_SCHEMA_VERSION, MIGRATIONS, openStore, schemaVersion } from '../src/index.ts';
import { tempDbPath } from './helpers.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

it('nâng cấp DB version 10: lần nhận cũ còn nguyên; hai bảng mới có đủ ràng buộc', () => {
  const t = tempDbPath();
  cleanups.push(t.cleanup);
  const v10 = openStore(t.file, MIGRATIONS.slice(0, 10));
  v10.exec(`INSERT INTO projects (id, name, path, settings_json, created_at) VALUES ('p1', 'web-shop', 'C:/repo', '{}', 1);
    INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('w1', '{}', 1);
    INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, params_json, state, created_at, updated_at) VALUES ('s1', 1, 'p1', 'w1', 'Phiên 1', '{}', 'running', 1, 1);
    INSERT INTO board_accept (card_id, project_id, content_hash, workflow_source, workflow_hash, mode, accepted_at) VALUES ('c1', 'p1', 'h', 'project', 'w', 'normal', 5);`);
  v10.close();
  const db = openStore(t.file);
  cleanups.push(() => db.close());
  expect(schemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);
  expect(db.prepare('SELECT card_id AS card, accepted_at AS at, pr_target AS target FROM board_accept').all()).toEqual([{ card: 'c1', at: 5, target: null }]);
  expect(() => db.exec("UPDATE board_accept SET pr_target = 'la'")).toThrow(/CHECK/);

  const watch = (url: string, session: string) => db.prepare('INSERT INTO pr_watch (pr_url, project_id, session_id) VALUES (?, ?, ?)').run(url, 'p1', session);
  watch('u1', 's1');
  expect(db.prepare('SELECT state, read_at AS readAt, error FROM pr_watch').all()).toEqual([{ state: 'unknown', readAt: null, error: null }]);
  expect(() => watch('u1', 's1')).toThrow(/UNIQUE/);
  expect(() => watch('u2', 'khong-co')).toThrow(/FOREIGN KEY/);
  const give = (id: string) => db.prepare("INSERT INTO pr_feedback_given VALUES ('s1', 'u1', ?, 'h')").run(id);
  give('');
  give('a');
  expect(() => give('a')).toThrow(/UNIQUE/);
});
