// Migration 003 (T-06-08, 02 §10.1): bảng Phase 2, đổi tên memory_tree_hash → memory_versions_json, sessions thêm
// workspace_json + pause_reason, index Phase 2 (gồm ba index F13).
import { afterEach, describe, expect, it } from 'vitest';
import {
  SqliteTooOldError, compareVersions, migrate, openDb, openStore, schemaVersion, type Db, type Migration,
} from '../src/index.ts';
import { migration001 } from '../src/migrations/001_phase1.ts';
import { migration002 } from '../src/migrations/002_agent_turns_cost.ts';
import { migration003 } from '../src/migrations/003_phase2.ts';
import { tempDbPath } from './helpers.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

function tempFile(): string {
  const t = tempDbPath();
  cleanups.push(t.cleanup);
  return t.file;
}
/** Dừng ở version 3 (migration 004 có test riêng, schema004.test.ts). */
const V3 = [migration001, migration002, migration003];
function open(file: string, migrations: readonly Migration[] = V3): Db {
  const db = openStore(file, migrations);
  cleanups.push(() => db.close());
  return db;
}

// Cột của mọi bảng theo 02 §10.1 (so theo tập: ADD COLUMN chỉ thêm ở cuối bảng).
const COLUMNS: Record<string, string[]> = {
  projects: ['id', 'name', 'path', 'created_at', 'settings_json'],
  sessions: [
    'id', 'seq', 'project_id', 'parent_id', 'workflow_snapshot', 'title', 'request', 'params_json', 'state', 'state_reason',
    'waiting_for', 'resumable', 'current_step_id', 'iteration', 'budget_json', 'usage_json', 'pinned', 'archived',
    'created_at', 'updated_at', 'ended_at', 'workspace_json', 'pause_reason',
  ],
  step_runs: [
    'id', 'session_id', 'step_id', 'attempt', 'iteration', 'cause', 'cause_step_run_id', 'state', 'started_at', 'ended_at',
    'output_json', 'reason', 'head_before', 'head_after', 'checked_sha',
  ],
  loop_counters: ['session_id', 'from_step_id', 'to_step_id', 'count'],
  findings: [
    'id', 'session_id', 'fingerprint', 'file', 'line', 'severity', 'message', 'source', 'state', 'first_seen_run',
    'last_seen_run', 'resolved_in_run', 'resolved_by', 'resolution_note', 'merged_into', 'created_at', 'updated_at',
  ],
  finding_occurrences: ['finding_id', 'step_run_id', 'severity', 'raw_json'],
  step_run_feedback: ['step_run_id', 'finding_id'],
  agent_turns: [
    'id', 'step_run_id', 'provider', 'model', 'sdk_session_id', 'input_tokens', 'output_tokens', 'cache_read', 'cache_write',
    'cost_usd_estimate', 'compactions', 'transcript_path', 'started_at', 'ended_at', 'error_code',
  ],
  approvals: ['id', 'session_id', 'step_run_id', 'kind', 'state', 'payload_json', 'decision', 'comment', 'decided_at'],
  events: ['id', 'ts', 'session_id', 'type', 'actor', 'payload_json', 'key_id', 'hash_prev', 'hash', 'mac'],
  decisions: [
    'id', 'session_id', 'step_run_id', 'point', 'question_key', 'question_hash', 'question_json', 'state_hash', 'state_path',
    'truncated', 'provider', 'profile', 'model', 'option_seed', 'answer_json', 'label', 'probability', 'confidence',
    'threshold', 'source', 'error_code', 'latency_ms', 'input_tokens', 'output_tokens', 'subject_type', 'subject_id',
    'created_at',
  ],
  workflow_snapshots: ['hash', 'workflow_json', 'policy_json', 'agents_json', 'memory_versions_json', 'memory_config_json', 'created_at'],
  memory_units: [
    'project_id', 'source', 'version', 'id', 'tier', 'scope', 'kind', 'path', 'title', 'summary', 'status', 'tags_json',
    'paths_json', 'provenance_json', 'created', 'updated', 'needs_verify', 'verify_reason',
  ],
  memory_links: ['project_id', 'source', 'version', 'from_id', 'to_id'],
  memory_fts: ['title', 'summary', 'body', 'tags'],
  memory_usage: [
    'id', 'step_run_id', 'scope', 'tier', 'unit_id', 'kind', 'strategy', 'mode', 'level', 'score', 'signals_json', 'reason',
    'tokens_est', 'bytes_read', 'decision_id', 'created_at',
  ],
  memory_proposals: [
    'id', 'session_id', 'step_run_id', 'consolidator', 'proposal_json', 'state', 'action', 'target_id', 'hidden',
    'decision_ids_json', 'approval_id', 'commit_sha', 'created_at', 'decided_at',
  ],
  memory_commits: ['sha', 'session_id', 'approval_id', 'content_hash', 'entry_ids_json', 'created_at'],
  personal_memory: ['id', 'project_id', 'title', 'summary', 'body', 'tags_json', 'paths_json', 'created_at', 'updated_at'],
  memory_eval_runs: ['id', 'project_id', 'strategies_json', 'dataset_hash', 'metrics_json', 'created_at'],
  leases: ['session_id', 'executor_id', 'acquired_at'],
  settings: ['key', 'value_json'],
  schema_meta: ['version'],
};

// Index của 02 §10.1 (cả Phase 1 lẫn Phase 2). `true` = UNIQUE.
const INDEXES: Record<string, [string[], boolean?]> = {
  sessions_project_updated: [['project_id', 'updated_at']],
  sessions_parent: [['parent_id']],
  sessions_state: [['state']],
  step_runs_session_iteration: [['session_id', 'iteration']],
  findings_session_fingerprint: [['session_id', 'fingerprint'], true],
  findings_session_state: [['session_id', 'state']],
  finding_occurrences_step_run: [['step_run_id']],
  events_session_id: [['session_id', 'id']],
  approvals_state: [['state']],
  decisions_session_created: [['session_id', 'created_at']],
  decisions_point_created: [['point', 'created_at']],
  decisions_memo: [['session_id', 'step_run_id', 'question_hash', 'state_hash', 'model']],
  memory_usage_scope_unit_created: [['scope', 'unit_id', 'created_at']],
  memory_usage_step_run: [['step_run_id']],
  memory_proposals_session_state: [['session_id', 'state']],
  events_type_id: [['type', 'id']],
  events_ts: [['ts']],
  agent_turns_started: [['started_at']],
};

const userTables = (db: Db): string[] =>
  db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'memory_fts_%' ORDER BY name",
    )
    .all<{ name: string }>()
    .map((r) => r.name);

function seedV2(db: Db): void {
  db.exec(`
    INSERT INTO projects (id, name, path, created_at) VALUES ('p1', 'Dự án', 'C:\\dự án\\a b', 1);
    INSERT INTO workflow_snapshots (hash, workflow_json, memory_tree_hash, memory_config_json, created_at)
      VALUES ('w1', '{}', 'abc123', '{"level":"lean"}', 1), ('w2', '{}', NULL, NULL, 2);
    INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, params_json, state, created_at, updated_at)
      VALUES ('s1', 1, 'p1', 'w1', 'Phiên cũ', '{}', 'paused', 1, 1);
    INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, cause, state)
      VALUES ('r1', 's1', 'code', 1, 1, 'start', 'passed');
    INSERT INTO agent_turns (id, step_run_id, provider, model, input_tokens, output_tokens, compactions)
      VALUES ('t1', 'r1', 'claude', 'sonnet', 10, 5, 1);
  `);
}

describe('migration 003 — bảng Phase 2 (02 §10.1, T-06-08)', () => {
  it('DB rỗng → version 3; đủ bảng, cột đúng 02 §10.1; foreign_keys bật', () => {
    const db = open(tempFile());
    expect(schemaVersion(db)).toBe(3);
    expect(userTables(db)).toEqual(Object.keys(COLUMNS).sort());
    for (const [table, cols] of Object.entries(COLUMNS)) {
      const actual = db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>().map((c) => c.name);
      expect([...actual].sort(), table).toEqual([...cols].sort());
    }
    expect(db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 });
  });

  it('đủ index của 02 §10.1, đúng cột và UNIQUE', () => {
    const db = open(tempFile());
    for (const [name, [cols, unique]] of Object.entries(INDEXES)) {
      expect(db.prepare(`PRAGMA index_info(${name})`).all<{ name: string }>().map((c) => c.name), name).toEqual(cols);
      const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?").get<{ sql: string }>(name);
      expect(row?.sql.startsWith('CREATE UNIQUE INDEX') ?? false, name).toBe(unique === true);
    }
  });

  it('nâng cấp DB version 2 có dữ liệu → version 3: memory_tree_hash thành {"teamTree"}, null giữ null, dữ liệu cũ còn', () => {
    const file = tempFile();
    const v2 = openStore(file, [migration001, migration002]);
    seedV2(v2);
    v2.close();
    const db = open(file);
    expect(schemaVersion(db)).toBe(3);
    const snaps = db.prepare('SELECT hash, memory_versions_json, memory_config_json FROM workflow_snapshots ORDER BY hash').all();
    expect(snaps).toEqual([
      { hash: 'w1', memory_versions_json: '{"teamTree":"abc123"}', memory_config_json: '{"level":"lean"}' },
      { hash: 'w2', memory_versions_json: null, memory_config_json: null },
    ]);
    expect(db.prepare("SELECT title, state, workspace_json, pause_reason FROM sessions WHERE id = 's1'").get()).toEqual({
      title: 'Phiên cũ', state: 'paused', workspace_json: null, pause_reason: null,
    });
    expect(db.prepare("SELECT compactions FROM agent_turns WHERE id = 't1'").get()).toEqual({ compactions: 1 });
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(db.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
  });

  it('sessions.pause_reason chỉ nhận user / app_quit / NULL (F03 R1, F16 R18)', () => {
    const file = tempFile();
    const v2 = openStore(file, [migration001, migration002]);
    seedV2(v2);
    v2.close();
    const db = open(file);
    const set = (v: string | null) => db.prepare("UPDATE sessions SET pause_reason = ? WHERE id = 's1'").run(v);
    expect(set('user').changes).toBe(1);
    expect(set('app_quit').changes).toBe(1);
    expect(set(null).changes).toBe(1);
    expect(() => set('khác')).toThrow(/CHECK/);
  });

  it('FK của bảng Phase 2: finding / approval / decision trỏ tới bản ghi không có → lỗi', () => {
    const file = tempFile();
    const v2 = openStore(file, [migration001, migration002]);
    seedV2(v2);
    v2.close();
    const db = open(file);
    db.exec(`
      INSERT INTO findings (id, session_id, fingerprint, severity, message, source, state, first_seen_run, last_seen_run,
        created_at, updated_at) VALUES ('f1', 's1', 'fp', 'high', 'm', 'review', 'open', 'r1', 'r1', 1, 1);
      INSERT INTO finding_occurrences (finding_id, step_run_id, severity) VALUES ('f1', 'r1', 'high');
      INSERT INTO step_run_feedback (step_run_id, finding_id) VALUES ('r1', 'f1');
      INSERT INTO loop_counters (session_id, from_step_id, to_step_id, count) VALUES ('s1', 'test', 'code', 1);
      INSERT INTO approvals (id, session_id, step_run_id, kind, state, payload_json) VALUES ('a1', 's1', 'r1', 'plan', 'pending', '{}');
      INSERT INTO decisions (id, session_id, step_run_id, point, question_hash, question_json, source, created_at)
        VALUES ('d1', 's1', 'r1', 'finding.resolved', 'qh', '{}', 'default', 1);
      INSERT INTO decisions (id, point, question_hash, question_json, option_seed, source, created_at)
        VALUES ('d2', 'finding.resolved', 'qh', '{}', 42, 'default', 1);
    `);
    // option_seed là số nguyên (DecisionRecord.optionSeed); question_json bắt buộc.
    expect(db.prepare("SELECT typeof(option_seed) AS t FROM decisions WHERE id = 'd2'").get()).toEqual({ t: 'integer' });
    expect(() =>
      db.exec("INSERT INTO decisions (id, point, question_hash, source, created_at) VALUES ('d3', 'finding.resolved', 'qh', 'default', 1)"),
    ).toThrow(/NOT NULL/);
    expect(() =>
      db.exec(`INSERT INTO findings (id, session_id, fingerprint, severity, message, source, state, first_seen_run, last_seen_run,
        created_at, updated_at) VALUES ('f2', 's1', 'fp2', 'low', 'm', 'review', 'open', 'không-có', 'r1', 1, 1)`),
    ).toThrow(/FOREIGN KEY/);
    expect(() =>
      db.exec("INSERT INTO approvals (id, session_id, step_run_id, kind, state, payload_json) VALUES ('a2', 's1', 'x', 'plan', 'pending', '{}')"),
    ).toThrow(/FOREIGN KEY/);
    expect(() =>
      db.exec(`INSERT INTO findings (id, session_id, fingerprint, severity, message, source, state, first_seen_run, last_seen_run,
        created_at, updated_at) VALUES ('f3', 's1', 'fp', 'low', 'm', 'review', 'open', 'r1', 'r1', 1, 1)`),
    ).toThrow(/UNIQUE/);
    expect(() =>
      db.exec("INSERT INTO memory_usage (id, step_run_id, scope, unit_id, kind, decision_id, created_at) VALUES ('u1', 'r1', 'team', 'x', 'injected', 'không-có', 1)"),
    ).toThrow(/FOREIGN KEY/);
  });

  it('memory_fts: trigram bỏ dấu tiếng Việt, rowid nối memory_units (F15 R9)', () => {
    const db = open(tempFile());
    db.exec(`
      INSERT INTO projects (id, name, path, created_at) VALUES ('p1', 'P', 'C:\\p', 1);
      INSERT INTO memory_units (project_id, source, version, id, tier, scope, title) VALUES ('p1', 'team', 'v1', 'auth', 'semantic', 'team', 'Xác thực');
    `);
    const unit = db.prepare("SELECT rowid AS rowid FROM memory_units WHERE id = 'auth'").get<{ rowid: number }>();
    db.prepare('INSERT INTO memory_fts (rowid, title, summary, body, tags) VALUES (?, ?, ?, ?, ?)').run(
      unit?.rowid, 'Xác thực người dùng', 'Đăng nhập bằng token', 'Tiếng Việt có dấu', 'auth',
    );
    const hit = (q: string) => db.prepare('SELECT rowid AS rowid FROM memory_fts WHERE memory_fts MATCH ?').all<{ rowid: number }>(q);
    expect(hit('xac thuc')).toEqual([{ rowid: unit?.rowid }]);
    expect(hit('tieng viet')).toEqual([{ rowid: unit?.rowid }]);
    expect(hit('không thấy')).toEqual([]);
  });
});

describe('migration: kiểm phiên bản SQLite (minSqlite)', () => {
  it('compareVersions so theo số', () => {
    expect(compareVersions('3.45.0', '3.45.0')).toBe(0);
    expect(compareVersions('3.9.0', '3.45.0')).toBeLessThan(0);
    expect(compareVersions('3.54.1', '3.45')).toBeGreaterThan(0);
  });

  it('SQLite thấp hơn yêu cầu → SqliteTooOldError trước khi chạy migration nào, DB giữ version cũ', () => {
    const db = openDb(tempFile());
    cleanups.push(() => db.close());
    const ms: Migration[] = [
      { version: 1, name: 'a', sql: 'CREATE TABLE a (id INTEGER PRIMARY KEY)' },
      { version: 2, name: 'b', sql: 'CREATE TABLE b (id INTEGER PRIMARY KEY)', minSqlite: '999.0.0' },
    ];
    expect(() => migrate(db, ms)).toThrow(SqliteTooOldError);
    expect(schemaVersion(db)).toBe(0);
    expect(migrate(db, ms.slice(0, 1)).to).toBe(1);
    expect(() => migrate(db, ms)).toThrow(/cần ≥ 999\.0\.0/);
    expect(schemaVersion(db)).toBe(1);
  });
});
