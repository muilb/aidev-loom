// Migration 019 (T-15-34, F15 §6, ADR-043): ghi nhớ tạm, lần chốt bài học, `memory_commits` có hai kiểu. Chạy trên dữ liệu có sẵn ở mọi bảng cũ liên quan.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { MIGRATIONS, copyBeforeUpgrade, openStore, schemaVersion } from '../src/index.ts';
import { tempDbPath } from './helpers.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});
type Store = ReturnType<typeof openStore>;
const V18 = MIGRATIONS.slice(0, 18);
const V19 = MIGRATIONS.slice(0, 19);

/** DB của bản app trước: một project, hai session, phiếu duyệt, event, và ba commit memory có lỗ ở `rowid`. */
function oldData(extra = ''): string {
  const t = tempDbPath('aidev.db');
  cleanups.push(t.cleanup);
  const db = openStore(t.file, V18);
  db.exec(`INSERT INTO projects (id, name, path, created_at) VALUES ('p', 'Dự án', '/x', 1);
    INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('h', '{}', 1);
    INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, params_json, state, created_at, updated_at) VALUES
      ('s1', 1, 'p', 'h', 'một', '{}', 'done', 1, 1), ('s2', 2, 'p', 'h', 'hai', '{}', 'waiting', 1, 1);
    INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state) VALUES ('r1', 's1', 'memory', 1, 1, 'passed'), ('r2', 's2', 'memory', 1, 1, 'passed');
    INSERT INTO approvals (id, session_id, step_run_id, kind, state, payload_json) VALUES ('a1', 's1', 'r1', 'memory', 'approved', '{}'), ('a2', 's2', 'r2', 'memory', 'approved', '{}');
    INSERT INTO events (id, ts, session_id, type, actor, payload_json, key_id, hash_prev, hash, mac) VALUES (1, 1, 's1', 'session_created', 'user', '{}', 'k', '', 'h', 'm');
    INSERT INTO memory_commits (sha, session_id, approval_id, content_hash, entry_ids_json, created_at) VALUES
      ('bo', 's1', 'a1', 'h0', '[]', 1), ('zz', 's1', 'a1', 'h1', '["e1"]', 5), ('aa', 's1', 'a1', 'h2', '["e2","e3"]', 5), ('mm', 's2', 'a2', 'h3', '[]', 7);
    DELETE FROM memory_commits WHERE sha = 'bo';${extra}`);
  db.close();
  return t.file;
}
const open = (file: string, migrations = V19): Store => {
  const db = openStore(file, migrations);
  cleanups.push(() => db.close());
  return db;
};
/** Hai câu đọc thật: `engine-host/src/policy.ts` và `kernel/src/runner/git-provenance.ts`. */
const readers = (db: Store) => ['s1', 's2'].map((id) => [
  db.prepare('SELECT sha, content_hash AS hash FROM memory_commits WHERE session_id = ? LIMIT 500').all(id),
  db.prepare('SELECT sha FROM memory_commits WHERE session_id = ? ORDER BY created_at').all(id),
]);
const dump = (db: Store) => Object.fromEntries(['projects', 'sessions', 'step_runs', 'approvals', 'events', 'workflow_snapshots'].map((t) => [t, db.prepare(`SELECT rowid, * FROM ${t}`).all()]));

it('nâng DB version 18 có dữ liệu: bảng khác giữ nguyên, hai chỗ đọc commit memory theo session cho kết quả như cũ, khoá ngoại không hỏng', () => {
  const file = oldData();
  const old = openStore(file, V18);
  const before = [dump(old), readers(old), old.prepare('SELECT rowid, sha, session_id, approval_id, content_hash, entry_ids_json, created_at FROM memory_commits').all()];
  old.close();
  const db = open(file);
  expect(schemaVersion(db)).toBe(19);
  expect([dump(db), readers(db), db.prepare('SELECT rowid, sha, session_id, approval_id, content_hash, entry_ids_json, created_at FROM memory_commits').all()]).toEqual(before);
  expect(db.prepare('SELECT COUNT(*) AS n FROM memory_commits WHERE batch_id IS NOT NULL').get()).toEqual({ n: 0 });
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  expect(db.prepare('PRAGMA integrity_check').all()).toEqual([{ integrity_check: 'ok' }]);
  expect(db.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'memory_proposals%' OR name LIKE 'memory_commits_%'").all()).toEqual([]);
});

it('mỗi commit memory thuộc đúng một kiểu: session kèm phiếu, hoặc một lần chốt', () => {
  const db = open(oldData());
  db.exec("INSERT INTO memory_batches (id, project_id, base_sha, content_hash, note_ids_json, state, created_at) VALUES ('b1', 'p', 'c0', 'h', '[]', 'draft', 1)");
  const add = (sha: string, session: string | null, approval: string | null, batch: string | null) =>
    db.prepare("INSERT INTO memory_commits (sha, session_id, approval_id, batch_id, content_hash, entry_ids_json, created_at) VALUES (?, ?, ?, ?, 'h', '[]', 9)").run(sha, session, approval, batch);
  const before = readers(db);
  add('lo1', null, null, 'b1');
  expect(readers(db)).toEqual(before);
  add('se1', 's1', 'a1', null);
  type Owner = [session: string | null, approval: string | null, batch: string | null];
  const wrong: Owner[] = [['s1', 'a1', 'b1'], ['s1', null, 'b1'], [null, 'a1', 'b1'], ['s1', null, null], [null, 'a1', null], [null, null, null]];
  for (const [i, v] of wrong.entries()) {
    expect(() => add(`x${i}`, ...v), JSON.stringify(v)).toThrow(/CHECK/);
  }
  expect(() => add('x9', null, null, 'khong-co')).toThrow(/FOREIGN KEY/);
  expect(() => add('zz', 's1', 'a1', null)).toThrow(/UNIQUE/);
});

it('ghi nhớ tạm và lần chốt chỉ nhận giá trị có trong đặc tả', () => {
  const db = open(oldData());
  const note = (id: string, over: { project?: string; session?: string | null; origin?: string; state?: string; rev?: number } = {}) => {
    const v = { project: 'p', session: null, origin: 'user', state: 'open', rev: 1, ...over };
    db.prepare("INSERT INTO memory_notes (id, project_id, session_id, origin, note_json, state, rev, created_at) VALUES (?, ?, ?, ?, '{}', ?, ?, 1)").run(id, v.project, v.session, v.origin, v.state, v.rev);
  };
  for (const origin of ['agent', 'engine', 'user']) for (const state of ['open', 'chosen', 'dropped']) note(`${origin}-${state}`, { origin, state, session: 's1' });
  note('khong-session');
  for (const [i, bad] of [{ origin: 'jev' }, { state: 'done' }, { rev: 0 }].entries()) expect(() => note(`x${i}`, bad)).toThrow(/CHECK/);
  for (const [i, bad] of [{ project: 'q' }, { session: 's9' }].entries()) expect(() => note(`y${i}`, bad)).toThrow(/FOREIGN KEY/);
  expect(db.prepare("EXPLAIN QUERY PLAN SELECT id FROM memory_notes WHERE project_id = 'p' AND state = 'open'").all<{ detail: string }>().map((r) => r.detail).join()).toContain('memory_notes_project_state');
  const batch = (state: string) => db.prepare("INSERT INTO memory_batches (id, project_id, base_sha, content_hash, note_ids_json, state, created_at) VALUES (?, 'p', 'c0', 'h', '[]', ?, 1)").run(state, state);
  for (const state of ['draft', 'committed', 'pushed', 'failed']) batch(state);
  expect(() => batch('merged')).toThrow(/CHECK/);
});

it('`memory_proposals` còn dòng → dừng, nói rõ bảng nào, DB vẫn ở version 18 với đủ dữ liệu', () => {
  const file = oldData("INSERT INTO memory_proposals (id, session_id, consolidator, proposal_json, state, action, created_at) VALUES ('m1', 's1', 'agent', '{}', 'pending', 'add', 1);");
  expect(() => openStore(file, V19)).toThrow(/memory_proposals_has_rows/);
  const db = open(file, V18);
  expect([schemaVersion(db), db.prepare('SELECT id FROM memory_proposals').all(), db.prepare('SELECT COUNT(*) AS n FROM memory_commits').get()]).toEqual([18, [{ id: 'm1' }], { n: 3 }]);
  expect(db.prepare("SELECT name FROM sqlite_master WHERE name IN ('memory_notes', 'memory_batches', 'memory_proposals_guard')").all()).toEqual([]);
});

it('F16 R32: có bản chép của version 18 trước khi nâng lên 19; thay bằng bản chép thì bản app trước mở được, rồi nâng lại được', async () => {
  const file = oldData();
  const dir = path.join(path.dirname(file), 'backup');
  const copy = () => copyBeforeUpgrade({ file, dir, latest: 19, now: Date.parse('2027-01-02T00:00:00Z'), onError: (e) => { throw e; } });
  expect(await copy()).toBe('made');
  expect(fs.readdirSync(dir)).toEqual(['aidev-v18-2027-01-02T00-00-00Z.db']);
  const db = openStore(file, V19);
  const after = readers(db);
  db.close();
  expect(await copy()).toBe('none');
  for (const end of ['', '-wal', '-shm']) fs.rmSync(file + end, { force: true });
  fs.copyFileSync(path.join(dir, 'aidev-v18-2027-01-02T00-00-00Z.db'), file);
  const old = openStore(file, V18);
  expect([schemaVersion(old), readers(old), old.prepare('SELECT COUNT(*) AS n FROM memory_proposals').get()]).toEqual([18, after, { n: 0 }]);
  old.close();
  const again = open(file);
  expect([schemaVersion(again), readers(again)]).toEqual([19, after]);
});
