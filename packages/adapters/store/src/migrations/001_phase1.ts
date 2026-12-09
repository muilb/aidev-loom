// Migration 001 — bảng Phase 1 theo đúng cột 02 §10.1 (README kế hoạch Phase 1 §3).
// Bảng Phase 2+ (findings, approvals, decisions, memory_*, …) thêm bằng migration sau.
// `schema_meta` do runner tạo (cần đọc version trước khi có migration nào).
// Kiểu cột: spec không quy định; bảng không STRICT. Id dạng TEXT (ULID, 02 §3), riêng `events.id`
// là INTEGER tự tăng để chuỗi hash có thứ tự toàn cục (02 §10.2). Thời gian / boolean: INTEGER.
import type { Migration } from '../migrate.ts';

const sql = /* sql */ `
CREATE TABLE projects (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  path          TEXT NOT NULL UNIQUE,
  created_at    INTEGER NOT NULL,
  settings_json TEXT
);

CREATE TABLE workflow_snapshots (
  hash               TEXT PRIMARY KEY,
  workflow_json      TEXT NOT NULL,
  policy_json        TEXT,
  agents_json        TEXT,
  memory_tree_hash   TEXT,
  memory_config_json TEXT,
  created_at         INTEGER NOT NULL
);

CREATE TABLE sessions (
  id                TEXT PRIMARY KEY,
  seq               INTEGER NOT NULL UNIQUE,
  project_id        TEXT REFERENCES projects(id),
  parent_id         TEXT REFERENCES sessions(id),
  workflow_snapshot TEXT NOT NULL REFERENCES workflow_snapshots(hash),
  title             TEXT NOT NULL,
  request           TEXT,
  params_json       TEXT NOT NULL,
  state             TEXT NOT NULL,
  state_reason      TEXT,
  waiting_for       TEXT,
  resumable         INTEGER NOT NULL DEFAULT 0,
  current_step_id   TEXT,
  iteration         INTEGER NOT NULL DEFAULT 1,
  budget_json       TEXT,
  usage_json        TEXT,
  pinned            INTEGER NOT NULL DEFAULT 0,
  archived          INTEGER NOT NULL DEFAULT 0,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  ended_at          INTEGER
);

CREATE TABLE step_runs (
  id                TEXT PRIMARY KEY,
  session_id        TEXT NOT NULL REFERENCES sessions(id),
  step_id           TEXT NOT NULL,
  attempt           INTEGER NOT NULL,
  iteration         INTEGER NOT NULL,
  cause             TEXT,
  cause_step_run_id TEXT REFERENCES step_runs(id),
  state             TEXT NOT NULL,
  started_at        INTEGER,
  ended_at          INTEGER,
  output_json       TEXT,
  reason            TEXT,
  head_before       TEXT,
  head_after        TEXT,
  checked_sha       TEXT
);

CREATE TABLE agent_turns (
  id              TEXT PRIMARY KEY,
  step_run_id     TEXT NOT NULL REFERENCES step_runs(id),
  provider        TEXT NOT NULL,
  model           TEXT,
  sdk_session_id  TEXT,
  input_tokens    INTEGER,
  output_tokens   INTEGER,
  cache_read      INTEGER,
  cache_write     INTEGER,
  transcript_path TEXT,
  started_at      INTEGER,
  ended_at        INTEGER,
  error_code      TEXT
);

-- Chỉ ghi thêm (02 §10.2); key_id/hash_prev/hash/mac có từ migration đầu (ADR-007).
CREATE TABLE events (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  ts           INTEGER NOT NULL,
  session_id   TEXT REFERENCES sessions(id),
  type         TEXT NOT NULL,
  actor        TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  key_id       TEXT NOT NULL,
  hash_prev    TEXT NOT NULL,
  hash         TEXT NOT NULL,
  mac          TEXT NOT NULL
);

CREATE TABLE leases (
  session_id  TEXT PRIMARY KEY REFERENCES sessions(id),
  executor_id TEXT NOT NULL,
  acquired_at INTEGER NOT NULL
);

CREATE TABLE settings (
  key        TEXT PRIMARY KEY,
  value_json TEXT NOT NULL
);

CREATE INDEX sessions_project_updated ON sessions(project_id, updated_at);
CREATE INDEX sessions_parent ON sessions(parent_id);
CREATE INDEX sessions_state ON sessions(state);
CREATE INDEX step_runs_session_iteration ON step_runs(session_id, iteration);
CREATE INDEX events_session_id ON events(session_id, id);

-- events chỉ-ghi-thêm: chặn UPDATE, DELETE, và INSERT trùng id (INSERT OR REPLACE xoá dòng cũ
-- mà không chạy trigger DELETE khi recursive_triggers tắt).
CREATE TRIGGER events_no_update BEFORE UPDATE ON events
BEGIN
  SELECT RAISE(ABORT, 'events là bảng chỉ-ghi-thêm: cấm UPDATE (02 §10.2)');
END;

CREATE TRIGGER events_no_delete BEFORE DELETE ON events
BEGIN
  SELECT RAISE(ABORT, 'events là bảng chỉ-ghi-thêm: cấm DELETE (02 §10.2)');
END;

CREATE TRIGGER events_no_replace BEFORE INSERT ON events
WHEN NEW.id IS NOT NULL AND EXISTS (SELECT 1 FROM events WHERE id = NEW.id)
BEGIN
  SELECT RAISE(ABORT, 'events là bảng chỉ-ghi-thêm: cấm ghi đè id đã có (02 §10.2)');
END;
`;

export const migration001: Migration = { version: 1, name: '001_phase1', sql };
