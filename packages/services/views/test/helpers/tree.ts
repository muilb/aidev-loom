// DB giả có session cho cây, dùng chung cho `tree.test.ts` và `tree.perf.test.ts`.
import { kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import { newUlid } from '@aidev/service-project';
import { afterEach } from 'vitest';
import { registerTreeViewHandlers, type SessionPort } from '../../src/tree.ts';

/** Engine giả của ca đang chạy; `setup` mở, `afterEach` đóng. */
export let env: KernelEnv;
afterEach(() => {
  env?.close();
  env = undefined as never;
});

export const P1 = '01JF00000000000000000000P1';
export const P2 = '01JF00000000000000000000P2';
let seq = 0;

export interface Opts {
  project?: string | null;
  parent?: string | null;
  state?: string;
  waitingFor?: string | null;
  workflow?: 'chat' | 'fix' | 'pr';
  title?: string;
  request?: string;
  updatedAt?: number;
  pinned?: boolean;
  archived?: boolean;
}

export function addSession(o: Opts = {}): string {
  const id = newUlid(1_700_000_000_000 + seq);
  seq++;
  env.db.prepare(`INSERT INTO sessions (id, seq, project_id, parent_id, workflow_snapshot, title, request, params_json, state, waiting_for,
    pinned, archived, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, '{}', ?, ?, ?, ?, 1, ?)`).run(
    id, seq, o.project ?? null, o.parent ?? null, o.workflow ?? 'fix', o.title ?? `phiên ${seq}`, o.request ?? null, o.state ?? 'succeeded',
    o.waitingFor ?? null, o.pinned ? 1 : 0, o.archived ? 1 : 0, o.updatedAt ?? seq,
  );
  return id;
}

export function setup(port?: SessionPort): void {
  seq = 0;
  env = kernelEnv();
  const db = env.db;
  // DB test của lõi dựng bảng migration 001 + 002; `workspace_json` là cột của 003 (F10 §6) mà cây đọc `branch`.
  db.exec('ALTER TABLE sessions ADD COLUMN workspace_json TEXT; ALTER TABLE sessions ADD COLUMN pause_reason TEXT');
  db.prepare("INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('chat', ?, 1)").run(JSON.stringify({ isolationLevel: 'A', source: 'builtin', workflow: { id: 'chat', title: 'Chat' } }));
  db.prepare("INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('fix', ?, 1)").run(JSON.stringify({ isolationLevel: 'A', source: 'builtin', workflow: { id: 'fix', title: 'Sửa lỗi' } }));
  db.prepare("INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('pr', ?, 1)").run(JSON.stringify({
    isolationLevel: 'A', source: 'builtin', workflow: { id: 'pr', title: 'Tới PR', steps: [{ id: 'code', uses: 'agent' }, { id: 'pr', uses: 'git.pr' }] },
  }));
  db.prepare("INSERT INTO projects (id, name, path, created_at, settings_json) VALUES (?, 'web-shop', 'D:/w', 1, ?)")
    .run(P1, JSON.stringify({ identity: null }));
  db.prepare("INSERT INTO projects (id, name, path, created_at, settings_json) VALUES (?, 'api', 'D:/a', 2, ?)")
    .run(P2, JSON.stringify({ identity: { name: 'a', email: 'a@x' } }));
  registerTreeViewHandlers(env.router, port ? { sessions: port } : {});
}

export const PR = 'https://github.example/o/r/pull/7';
const SHA = 'a'.repeat(40);
let run = 0;
export const workspace = (id: string, ws: unknown) =>
  env.db.prepare('UPDATE sessions SET workspace_json = ? WHERE id = ?').run(typeof ws === 'string' ? ws : JSON.stringify(ws), id);
/** Step run có output; `out` là object → JSON. */
export const stepRun = (sessionId: string, stepId: string, out: unknown) => {
  run++;
  env.db.prepare(`INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state, output_json) VALUES (?, ?, ?, 1, 1, ?, ?)`)
    .run(newUlid(1_800_000_000_000 + run), sessionId, stepId, out === null ? 'failed' : 'passed', out === null ? null : JSON.stringify(out));
};
export const pr = (kind: 'pr' | 'compare' | 'local', url?: string) => ({ kind, ...(url ? { url } : {}), pushedSha: SHA });
