// Migration 011 — góp ý trên PR (02 §10.1; F10 R11–R13, ADR-030; T-10-36).
// - `pr_watch`: lần đọc gần nhất của từng PR do máy này tạo; lần sau thay cả dòng. `snapshot_json` đã che secret, NULL = chưa đọc
//   được lần nào. `error` là mã lý do, không có thông điệp của `gh`. `approved`, `changes_requested`, `new_count` (góp ý mới của R13)
//   lưu sẵn để Bảng việc không phải đọc lại `snapshot_json`.
// - `pr_feedback_given`: góp ý nào đã giao cho session nào, ở bản nào; `remote_id` rỗng = lần giao chỉ có ý ghi thêm. Không có chữ
//   của góp ý.
// - `board_accept.pr_target`: nơi sửa người dùng thấy lúc nhận thẻ (F17 R23). NULL = không phải lần sửa, hoặc nhận từ trước bản này.
import type { Migration } from '../migrate.ts';

export const migration011: Migration = {
  version: 11,
  name: '011_pr_feedback',
  sql: /* sql */ `
CREATE TABLE pr_watch (
  pr_url        TEXT PRIMARY KEY,
  project_id    TEXT NOT NULL REFERENCES projects(id),
  session_id    TEXT NOT NULL REFERENCES sessions(id),
  state         TEXT NOT NULL DEFAULT 'unknown' CHECK (state IN ('open', 'merged', 'closed', 'unknown')),
  snapshot_json TEXT,
  head_sha      TEXT,
  changed_at    INTEGER,
  approved          INTEGER NOT NULL DEFAULT 0,
  changes_requested INTEGER NOT NULL DEFAULT 0,
  new_count         INTEGER NOT NULL DEFAULT 0,
  read_at       INTEGER,
  next_read_at  INTEGER,
  error         TEXT
);
CREATE INDEX pr_watch_project ON pr_watch(project_id);
CREATE INDEX pr_watch_session ON pr_watch(session_id);

CREATE TABLE pr_feedback_given (
  session_id   TEXT NOT NULL REFERENCES sessions(id),
  pr_url       TEXT NOT NULL,
  remote_id    TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  PRIMARY KEY (session_id, remote_id)
);
CREATE INDEX pr_feedback_given_pr ON pr_feedback_given(pr_url);

ALTER TABLE board_accept ADD COLUMN pr_target TEXT CHECK (pr_target IN ('continue', 'new_pr'));
`,
};
