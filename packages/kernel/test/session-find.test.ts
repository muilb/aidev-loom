// T-17-36: tìm session cho bên ngoài lõi (F17 R15, R23).
import { expect, it } from 'vitest';
import { prSessions, sessionsSince, sessionsWithPr } from '../src/index.ts';
import { kernelEnv } from './helpers/index.ts';

function setup() {
  const { db } = kernelEnv();
  // Như migration 004; package lõi không import adapters/store.
  const cols = db.prepare('PRAGMA table_info(sessions)').all<{ name: string }>().map((c) => c.name);
  if (!cols.includes('workspace_pin_json')) db.exec('ALTER TABLE sessions ADD COLUMN workspace_pin_json TEXT');
  db.exec(`INSERT INTO projects (id, name, path, created_at) VALUES ('P', 'p', 'p', 1), ('Q', 'q', 'q', 1);
    INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('w', '{"workflow":{"steps":[{"id":"pr","uses":"git.pr"}]}}', 1)`);
  let seq = 0;
  return {
    db,
    add(id: string, { project = 'P', at = 10, request = 'x' as string | null, worktree = true, pr = null as object | null } = {}) {
      db.prepare(`INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, request, params_json, state, workspace_pin_json, created_at, updated_at)
        VALUES (?, ?, ?, 'w', 't', ?, '{}', 'done', ?, ?, 1)`).run(id, ++seq, project, request, worktree ? '{}' : null, at);
      if (pr) db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state, output_json) VALUES (?, ?, 'pr', 1, 1, 'passed', ?)").run(`r-${id}`, id, JSON.stringify(pr));
    },
  };
}
const pushedSha = 'a'.repeat(40);

it('sessionsSince: đúng project, từ mốc trở đi (kể cả đúng mốc), bỏ session không có yêu cầu, tạo trước đứng trước', () => {
  const { db, add } = setup();
  add('sớm', { at: 9 });
  add('đúng mốc');
  add('project khác', { project: 'Q' });
  add('không yêu cầu', { request: null });
  add('sau', { at: 11, request: 'y' });
  expect(sessionsSince(db, 'P', 10)).toEqual([{ id: 'đúng mốc', request: 'x' }, { id: 'sau', request: 'y' }]);
});

it('sessionsWithPr: chỉ trong `ids`, có worktree và đã xong bước tạo PR; tạo sau đứng trước; không tự tạo được PR thì link là null', () => {
  const { db, add } = setup();
  const url = 'https://github.com/a/b/pull/1';
  add('có PR', { pr: { kind: 'pr', url, pushedSha } });
  add('không tạo được', { pr: { kind: 'local', pushedSha } });
  add('chưa tới bước', {});
  add('không worktree', { worktree: false, pr: { kind: 'pr', url, pushedSha } });
  add('ngoài danh sách', { pr: { kind: 'pr', url, pushedSha } });
  const ids = ['có PR', 'không tạo được', 'chưa tới bước', 'không worktree', 'lạ'];
  expect(sessionsWithPr(db, ids)).toEqual([{ id: 'không tạo được', prUrl: null }, { id: 'có PR', prUrl: url }]);
  expect(sessionsWithPr(db, [])).toEqual([]);
  add('project khác', { project: 'Q', pr: { kind: 'pr', url, pushedSha } });
  expect(prSessions(db, 'P').map((s) => s.id)).toEqual(['ngoài danh sách', 'không tạo được', 'có PR']);
});
