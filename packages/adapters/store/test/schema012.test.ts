// Migration 012 (T-07-04, F07 R5): `finding_occurrences.reporter`, mỗi reviewer trong một bước có dòng riêng.
import { afterEach, expect, it } from 'vitest';
import { LATEST_SCHEMA_VERSION, MIGRATIONS, openStore, schemaVersion } from '../src/index.ts';
import { tempDbPath } from './helpers.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

it('nâng cấp DB version 11: lần báo cũ còn nguyên với reporter rỗng; khoá mới cho hai reviewer cùng báo; còn khoá ngoại và index', () => {
  const t = tempDbPath();
  cleanups.push(t.cleanup);
  const v11 = openStore(t.file, MIGRATIONS.slice(0, 11));
  v11.exec(`INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('w1', '{}', 1);
    INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, created_at, updated_at) VALUES ('s1', 1, 'w1', 'Phiên 1', '{}', 'running', 1, 1);
    INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state) VALUES ('r1', 's1', 'review', 1, 1, 'failed'), ('r2', 's1', 'review', 1, 2, 'failed');
    INSERT INTO findings (id, session_id, fingerprint, severity, message, source, state, first_seen_run, last_seen_run, created_at, updated_at)
      VALUES ('f1', 's1', 'fp', 'major', 'Lỗi', 'review', 'open', 'r1', 'r2', 1, 1);
    INSERT INTO finding_occurrences (finding_id, step_run_id, severity, raw_json) VALUES ('f1', 'r1', 'major', '{"a":1}'), ('f1', 'r2', 'minor', NULL);`);
  v11.close();
  const db = openStore(t.file);
  cleanups.push(() => db.close());
  expect(schemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);
  expect(db.prepare('SELECT finding_id AS f, step_run_id AS r, reporter, severity, raw_json AS raw FROM finding_occurrences ORDER BY step_run_id').all()).toEqual([
    { f: 'f1', r: 'r1', reporter: '', severity: 'major', raw: '{"a":1}' },
    { f: 'f1', r: 'r2', reporter: '', severity: 'minor', raw: null },
  ]);
  const add = (finding: string, reporter: string) =>
    db.prepare("INSERT INTO finding_occurrences (finding_id, step_run_id, reporter, severity) VALUES (?, 'r1', ?, 'major')").run(finding, reporter);
  add('f1', 'review#1');
  add('f1', 'review#2');
  expect(() => add('f1', 'review#2')).toThrow(/UNIQUE/);
  expect(() => add('khong-co', 'review#1')).toThrow(/FOREIGN KEY/);
  expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'finding_occurrences' AND sql IS NOT NULL").all())
    .toEqual([{ name: 'finding_occurrences_step_run' }]);
  expect(db.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'finding_occurrences%new'").all()).toEqual([]);
});
