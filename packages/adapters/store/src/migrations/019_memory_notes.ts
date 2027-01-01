// Migration 019 (F15 R34–R41, §6; ADR-043; T-15-34) — ghi nhớ tạm, từng lần chốt bài học, và commit memory không cần session.
// - `memory_proposals` bỏ hẳn: `memory_notes` thay nó, và chưa bản app nào ghi bảng này. Có dòng nào thì `CHECK` bên dưới làm cả migration dừng, không xoá.
// - `memory_commits` dựng lại vì SQLite không bỏ được `NOT NULL` của cột có sẵn. Mỗi commit thuộc đúng một kiểu: session kèm phiếu duyệt, hoặc một lần chốt.
// - `note_json` đã che khoá trước khi ghi (R36). `rev` tăng mỗi lần sửa nội dung.
import type { Migration } from '../migrate.ts';

export const migration019: Migration = {
  version: 19,
  name: '019_memory_notes',
  sql: /* sql */ `
CREATE TABLE memory_proposals_guard (n INTEGER CONSTRAINT memory_proposals_has_rows CHECK (n = 0));
INSERT INTO memory_proposals_guard SELECT COUNT(*) FROM memory_proposals;
DROP TABLE memory_proposals_guard;
DROP TABLE memory_proposals;

CREATE TABLE memory_notes (
  id              TEXT PRIMARY KEY,
  project_id      TEXT NOT NULL REFERENCES projects(id),
  session_id      TEXT REFERENCES sessions(id),
  step_run_id     TEXT REFERENCES step_runs(id),
  origin          TEXT NOT NULL CHECK (origin IN ('agent', 'engine', 'user')),
  note_json       TEXT NOT NULL,
  state           TEXT NOT NULL CHECK (state IN ('open', 'chosen', 'dropped')),
  rev             INTEGER NOT NULL CHECK (rev >= 1),
  station_note_id TEXT,
  created_at      INTEGER NOT NULL,
  decided_at      INTEGER
);
CREATE INDEX memory_notes_project_state ON memory_notes(project_id, state);

CREATE TABLE memory_batches (
  id                TEXT PRIMARY KEY,
  project_id        TEXT NOT NULL REFERENCES projects(id),
  station_sprint_id TEXT,
  decided_by        TEXT,
  decided_at        INTEGER,
  base_sha          TEXT NOT NULL,
  content_hash      TEXT NOT NULL,
  note_ids_json     TEXT NOT NULL,
  branch            TEXT,
  pr_url            TEXT,
  state             TEXT NOT NULL CHECK (state IN ('draft', 'committed', 'pushed', 'failed')),
  created_at        INTEGER NOT NULL
);

CREATE TABLE memory_commits_new (
  sha            TEXT PRIMARY KEY,
  session_id     TEXT REFERENCES sessions(id),
  approval_id    TEXT REFERENCES approvals(id),
  batch_id       TEXT REFERENCES memory_batches(id),
  content_hash   TEXT NOT NULL,
  entry_ids_json TEXT NOT NULL,
  created_at     INTEGER NOT NULL,
  CHECK ((session_id IS NOT NULL AND approval_id IS NOT NULL AND batch_id IS NULL)
      OR (session_id IS NULL AND approval_id IS NULL AND batch_id IS NOT NULL))
);
INSERT INTO memory_commits_new (rowid, sha, session_id, approval_id, content_hash, entry_ids_json, created_at)
  SELECT rowid, sha, session_id, approval_id, content_hash, entry_ids_json, created_at FROM memory_commits;
DROP TABLE memory_commits;
ALTER TABLE memory_commits_new RENAME TO memory_commits;
`,
};
