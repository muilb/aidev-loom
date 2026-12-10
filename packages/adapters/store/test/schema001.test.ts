import { afterEach, describe, expect, it } from 'vitest';
import { SchemaTooNewError, openStore, schemaVersion, type Db } from '../src/index.ts';
import { migration001 } from '../src/migrations/001_phase1.ts';
import { tempDbPath } from './helpers.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

function store(file?: string): { db: Db; file: string } {
  let f = file;
  if (!f) {
    const t = tempDbPath();
    cleanups.push(t.cleanup);
    f = t.file;
  }
  const db = openStore(f, [migration001]);
  cleanups.push(() => db.close());
  return { db, file: f };
}

// Cột đúng thứ tự 02 §10.1 (chỉ bảng Phase 1).
const COLUMNS: Record<string, string[]> = {
  projects: ['id', 'name', 'path', 'created_at', 'settings_json'],
  sessions: [
    'id', 'seq', 'project_id', 'parent_id', 'workflow_snapshot', 'title', 'request', 'params_json',
    'state', 'state_reason', 'waiting_for', 'resumable', 'current_step_id', 'iteration', 'budget_json', 'usage_json',
    'pinned', 'archived', 'created_at', 'updated_at', 'ended_at',
  ],
  step_runs: [
    'id', 'session_id', 'step_id', 'attempt', 'iteration', 'cause', 'cause_step_run_id', 'state',
    'started_at', 'ended_at', 'output_json', 'reason', 'head_before', 'head_after', 'checked_sha',
  ],
  agent_turns: [
    'id', 'step_run_id', 'provider', 'model', 'sdk_session_id', 'input_tokens', 'output_tokens',
    'cache_read', 'cache_write', 'transcript_path', 'started_at', 'ended_at', 'error_code',
  ],
  events: ['id', 'ts', 'session_id', 'type', 'actor', 'payload_json', 'key_id', 'hash_prev', 'hash', 'mac'],
  workflow_snapshots: ['hash', 'workflow_json', 'policy_json', 'agents_json', 'memory_tree_hash', 'memory_config_json', 'created_at'],
  leases: ['session_id', 'executor_id', 'acquired_at'],
  settings: ['key', 'value_json'],
  schema_meta: ['version'],
};

const INDEXES: Record<string, string[]> = {
  sessions_project_updated: ['project_id', 'updated_at'],
  sessions_parent: ['parent_id'],
  sessions_state: ['state'],
  step_runs_session_iteration: ['session_id', 'iteration'],
  events_session_id: ['session_id', 'id'],
};

const H = '0'.repeat(64);
function seed(db: Db): void {
  db.exec(`
    INSERT INTO projects (id, name, path, created_at) VALUES ('p1', 'Dự án', 'C:\\dự án\\a b', 1);
    INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('w1', '{}', 1);
    INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, params_json, state, created_at, updated_at)
      VALUES ('s1', 1, 'p1', 'w1', 'Chat', '{}', 'queued', 1, 1);
  `);
}
const insertEvent = (db: Db, type: string, sessionId: string | null = 's1') =>
  db
    .prepare(
      'INSERT INTO events (ts, session_id, type, actor, payload_json, key_id, hash_prev, hash, mac) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(1, sessionId, type, 'engine', '{}', 'k1', H, 'h', 'm');

describe('migration 001 — bảng Phase 1 (02 §10.1)', () => {
  it('migrate DB rỗng (đường dẫn khoảng trắng + Unicode) → version 1, đủ bảng + cột đúng 02 §10.1', () => {
    const { db } = store();
    expect(schemaVersion(db)).toBe(1);
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all<{ name: string }>()
      .map((r) => r.name);
    expect(tables).toEqual(Object.keys(COLUMNS).sort());
    for (const [table, cols] of Object.entries(COLUMNS)) {
      const actual = db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>().map((c) => c.name);
      expect(actual, table).toEqual(cols);
    }
  });

  it('có đủ index của 02 §10.1 cho các bảng Phase 1', () => {
    const { db } = store();
    for (const [name, cols] of Object.entries(INDEXES)) {
      const actual = db.prepare(`PRAGMA index_info(${name})`).all<{ name: string }>().map((c) => c.name);
      expect(actual, name).toEqual(cols);
    }
  });

  it('mở lại là idempotent: không chạy lại, dữ liệu còn nguyên', () => {
    const { db, file } = store();
    seed(db);
    db.close();
    cleanups.pop();
    const { db: again } = store(file);
    expect(schemaVersion(again)).toBe(1);
    expect(again.prepare('SELECT title FROM sessions').get()).toEqual({ title: 'Chat' });
  });

  it('từ chối DB có schema mới hơn app', () => {
    const { db, file } = store();
    db.exec('UPDATE schema_meta SET version = 99');
    db.close();
    cleanups.pop();
    expect(() => openStore(file)).toThrow(SchemaTooNewError);
  });

  it('FK bật: session trỏ project / snapshot không có → lỗi; event không session được phép', () => {
    const { db } = store();
    seed(db);
    expect(() =>
      db.exec(`INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, params_json, state, created_at, updated_at)
               VALUES ('s2', 2, 'không-có', 'w1', 't', '{}', 'queued', 1, 1)`),
    ).toThrow(/FOREIGN KEY/);
    expect(() => insertEvent(db, 'x', 'không-có')).toThrow(/FOREIGN KEY/);
    expect(insertEvent(db, 'app_started', null).changes).toBe(1);
  });

  it('events.id tự tăng theo thứ tự ghi (thứ tự chuỗi hash)', () => {
    const { db } = store();
    seed(db);
    const a = insertEvent(db, 'a').lastInsertRowid;
    const b = insertEvent(db, 'b').lastInsertRowid;
    expect(Number(b)).toBe(Number(a) + 1);
  });
});

describe('INV-03: events chỉ ghi thêm (trigger 02 §10.2)', () => {
  it('INV-03: chặn UPDATE events', () => {
    const { db } = store();
    seed(db);
    insertEvent(db, 'session_created');
    expect(() => db.exec("UPDATE events SET type = 'sửa'")).toThrow(/chỉ-ghi-thêm: cấm UPDATE/);
    expect(() =>
      db.exec(`INSERT INTO events (id, ts, type, actor, payload_json, key_id, hash_prev, hash, mac)
               VALUES (1, 2, 't', 'a', '{}', 'k', '${H}', 'h', 'm') ON CONFLICT(id) DO UPDATE SET type = 'sửa'`),
    ).toThrow(/chỉ-ghi-thêm/);
    expect(db.prepare('SELECT type FROM events').all()).toEqual([{ type: 'session_created' }]);
  });

  it('INV-03: chặn DELETE events', () => {
    const { db } = store();
    seed(db);
    insertEvent(db, 'session_created');
    expect(() => db.exec('DELETE FROM events')).toThrow(/chỉ-ghi-thêm: cấm DELETE/);
    expect(db.prepare('SELECT count(*) AS n FROM events').get()).toEqual({ n: 1 });
  });

  it('INV-03: chặn INSERT OR REPLACE ghi đè event đã có', () => {
    const { db } = store();
    seed(db);
    insertEvent(db, 'session_created');
    expect(() =>
      db.exec(`INSERT OR REPLACE INTO events (id, ts, type, actor, payload_json, key_id, hash_prev, hash, mac)
               VALUES (1, 2, 'giả', 'a', '{}', 'k', '${H}', 'h', 'm')`),
    ).toThrow(/cấm ghi đè/);
    expect(db.prepare('SELECT type FROM events').all()).toEqual([{ type: 'session_created' }]);
  });

  it('INV-03: trigger chặn trong transaction → cả thay đổi trạng thái cùng transaction bị rollback', () => {
    const { db } = store();
    seed(db);
    insertEvent(db, 'session_created');
    expect(() =>
      db.tx(() => {
        db.exec("UPDATE sessions SET state = 'running' WHERE id = 's1'");
        db.exec('DELETE FROM events');
      }),
    ).toThrow(/chỉ-ghi-thêm/);
    expect(db.prepare('SELECT state FROM sessions').get()).toEqual({ state: 'queued' });
  });
});
