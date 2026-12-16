// Migration 003 — bảng Phase 2 theo đúng cột 02 §10.1 (T-06-08, kế hoạch Phase 2 §6 làn N-b, §7 số migration).
// - Bảng mới: loop_counters, findings, finding_occurrences, step_run_feedback, approvals, decisions, memory_units,
//   memory_links, memory_fts (FTS5 trigram remove_diacritics, cần SQLite ≥ 3.45.0), memory_usage, memory_proposals,
//   memory_commits, personal_memory, memory_eval_runs + index của 02 §10.1 (gồm ba index của F13 cho `audit.list`,
//   `usage.report`).
// - Bảng cũ: `workflow_snapshots.memory_tree_hash` (001) đổi tên thành `memory_versions_json`, giá trị cũ khác null thành
//   `{"teamTree": "<hash>"}`; giữ `memory_config_json`. `sessions` thêm `workspace_json` (F10 §6) và `pause_reason`
//   (F03 R1, F16 R18). `ADD COLUMN` chỉ thêm ở cuối bảng (thứ tự cột vật lý khác 02 §10.1, không ảnh hưởng truy vấn).
// Kiểu cột như 001: id TEXT, thời gian / boolean / số đếm INTEGER, xác suất / điểm REAL; cột `?` của 02 §10.1 cho phép NULL.
import type { Migration } from '../migrate.ts';

const oldTables = /* sql */ `
ALTER TABLE workflow_snapshots RENAME COLUMN memory_tree_hash TO memory_versions_json;
UPDATE workflow_snapshots SET memory_versions_json = json_object('teamTree', memory_versions_json)
  WHERE memory_versions_json IS NOT NULL;

ALTER TABLE sessions ADD COLUMN workspace_json TEXT;
ALTER TABLE sessions ADD COLUMN pause_reason TEXT CHECK (pause_reason IN ('user', 'app_quit'));
`;

const runnerTables = /* sql */ `
CREATE TABLE loop_counters (
  session_id   TEXT NOT NULL REFERENCES sessions(id),
  from_step_id TEXT NOT NULL,
  to_step_id   TEXT NOT NULL,
  count        INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (session_id, from_step_id, to_step_id)
);

CREATE TABLE findings (
  id              TEXT PRIMARY KEY,
  session_id      TEXT NOT NULL REFERENCES sessions(id),
  fingerprint     TEXT NOT NULL,
  file            TEXT,
  line            INTEGER,
  severity        TEXT NOT NULL,
  message         TEXT NOT NULL,
  source          TEXT NOT NULL,
  state           TEXT NOT NULL,
  first_seen_run  TEXT NOT NULL REFERENCES step_runs(id),
  last_seen_run   TEXT NOT NULL REFERENCES step_runs(id),
  resolved_in_run TEXT REFERENCES step_runs(id),
  resolved_by     TEXT,
  resolution_note TEXT,
  merged_into     TEXT REFERENCES findings(id),
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);

CREATE TABLE finding_occurrences (
  finding_id  TEXT NOT NULL REFERENCES findings(id),
  step_run_id TEXT NOT NULL REFERENCES step_runs(id),
  severity    TEXT NOT NULL,
  raw_json    TEXT,
  PRIMARY KEY (finding_id, step_run_id)
);

CREATE TABLE step_run_feedback (
  step_run_id TEXT NOT NULL REFERENCES step_runs(id),
  finding_id  TEXT NOT NULL REFERENCES findings(id),
  PRIMARY KEY (step_run_id, finding_id)
);

CREATE TABLE approvals (
  id           TEXT PRIMARY KEY,
  session_id   TEXT NOT NULL REFERENCES sessions(id),
  step_run_id  TEXT NOT NULL REFERENCES step_runs(id),
  kind         TEXT NOT NULL,
  state        TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  decision     TEXT,
  comment      TEXT,
  decided_at   INTEGER
);

CREATE TABLE decisions (
  id            TEXT PRIMARY KEY,
  session_id    TEXT REFERENCES sessions(id),
  step_run_id   TEXT REFERENCES step_runs(id),
  point         TEXT NOT NULL,
  question_key  TEXT,
  question_hash TEXT NOT NULL,
  question_json TEXT NOT NULL,
  state_hash    TEXT,
  state_path    TEXT,
  truncated     INTEGER NOT NULL DEFAULT 0,
  provider      TEXT,
  profile       TEXT,
  model         TEXT,
  option_seed   INTEGER,
  answer_json   TEXT,
  label         TEXT,
  probability   REAL,
  confidence    REAL,
  threshold     REAL,
  source        TEXT NOT NULL,
  error_code    TEXT,
  latency_ms    INTEGER,
  input_tokens  INTEGER,
  output_tokens INTEGER,
  subject_type  TEXT,
  subject_id    TEXT,
  created_at    INTEGER NOT NULL
);
`;

const memoryTables = /* sql */ `
-- Cache index, dựng lại được (F15 R7–R9). Không WITHOUT ROWID: rowid nối với memory_fts.
CREATE TABLE memory_units (
  project_id      TEXT NOT NULL REFERENCES projects(id),
  source          TEXT NOT NULL,
  version         TEXT NOT NULL,
  id              TEXT NOT NULL,
  tier            TEXT NOT NULL,
  scope           TEXT NOT NULL,
  kind            TEXT,
  path            TEXT,
  title           TEXT NOT NULL,
  summary         TEXT,
  status          TEXT,
  tags_json       TEXT,
  paths_json      TEXT,
  provenance_json TEXT,
  created         TEXT,
  updated         TEXT,
  needs_verify    INTEGER NOT NULL DEFAULT 0,
  verify_reason   TEXT,
  PRIMARY KEY (project_id, source, version, id)
);

CREATE TABLE memory_links (
  project_id TEXT NOT NULL REFERENCES projects(id),
  source     TEXT NOT NULL,
  version    TEXT NOT NULL,
  from_id    TEXT NOT NULL,
  to_id      TEXT NOT NULL
);

-- 02 §10.1, F15 R9: rowid ↔ memory_units.rowid; đ/Đ → d/D do app đổi ở cả index lẫn truy vấn.
CREATE VIRTUAL TABLE memory_fts USING fts5(title, summary, body, tags, tokenize = 'trigram remove_diacritics 1');

CREATE TABLE memory_usage (
  id           TEXT PRIMARY KEY,
  step_run_id  TEXT NOT NULL REFERENCES step_runs(id),
  scope        TEXT NOT NULL,
  tier         TEXT,
  unit_id      TEXT NOT NULL,
  kind         TEXT NOT NULL,
  strategy     TEXT,
  mode         TEXT,
  level        TEXT,
  score        REAL,
  signals_json TEXT,
  reason       TEXT,
  tokens_est   INTEGER,
  bytes_read   INTEGER,
  decision_id  TEXT REFERENCES decisions(id),
  created_at   INTEGER NOT NULL
);

CREATE TABLE memory_proposals (
  id                TEXT PRIMARY KEY,
  session_id        TEXT NOT NULL REFERENCES sessions(id),
  step_run_id       TEXT REFERENCES step_runs(id),
  consolidator      TEXT NOT NULL,
  proposal_json     TEXT NOT NULL,
  state             TEXT NOT NULL,
  action            TEXT NOT NULL,
  target_id         TEXT,
  hidden            INTEGER NOT NULL DEFAULT 0,
  decision_ids_json TEXT,
  approval_id       TEXT REFERENCES approvals(id),
  commit_sha        TEXT,
  created_at        INTEGER NOT NULL,
  decided_at        INTEGER
);

CREATE TABLE memory_commits (
  sha            TEXT PRIMARY KEY,
  session_id     TEXT NOT NULL REFERENCES sessions(id),
  approval_id    TEXT NOT NULL REFERENCES approvals(id),
  content_hash   TEXT NOT NULL,
  entry_ids_json TEXT NOT NULL,
  created_at     INTEGER NOT NULL
);

CREATE TABLE personal_memory (
  id         TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id),
  title      TEXT NOT NULL,
  summary    TEXT,
  body       TEXT,
  tags_json  TEXT,
  paths_json TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE memory_eval_runs (
  id              TEXT PRIMARY KEY,
  project_id      TEXT NOT NULL REFERENCES projects(id),
  strategies_json TEXT NOT NULL,
  dataset_hash    TEXT NOT NULL,
  metrics_json    TEXT NOT NULL,
  created_at      INTEGER NOT NULL
);
`;

const indexes = /* sql */ `
CREATE UNIQUE INDEX findings_session_fingerprint ON findings(session_id, fingerprint);
CREATE INDEX findings_session_state ON findings(session_id, state);
CREATE INDEX finding_occurrences_step_run ON finding_occurrences(step_run_id);
CREATE INDEX approvals_state ON approvals(state);
CREATE INDEX decisions_session_created ON decisions(session_id, created_at);
CREATE INDEX decisions_point_created ON decisions(point, created_at);
CREATE INDEX decisions_memo ON decisions(session_id, step_run_id, question_hash, state_hash, model);
CREATE INDEX memory_usage_scope_unit_created ON memory_usage(scope, unit_id, created_at);
CREATE INDEX memory_usage_step_run ON memory_usage(step_run_id);
CREATE INDEX memory_proposals_session_state ON memory_proposals(session_id, state);
CREATE INDEX events_type_id ON events(type, id);
CREATE INDEX events_ts ON events(ts);
CREATE INDEX agent_turns_started ON agent_turns(started_at);
`;

export const migration003: Migration = {
  version: 3,
  name: '003_phase2',
  minSqlite: '3.45.0',
  sql: oldTables + runnerTables + memoryTables + indexes,
};
