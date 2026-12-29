// Migration 008 — bốn bảng của bảng việc nhóm ở phía app (02 §10.1; F17 §6, plan F17 §5.2). Khoá máy để nối trạm không nằm ở
// đây (R31): main cất bằng `safeStorage`.
// - `board_link`: mỗi dòng là một lần máy này giữ thẻ, khoá theo mã giữ. `session_id` NULL = việc tự làm (R19); `closed_at`
//   NULL = còn giữ. Dòng đã đóng giữ lại để lần sửa sau tìm được session trước (R23).
// - `board_accept`: nội dung và bản workflow đã nhận (R10, R11); `mode` `from_base` = đã đồng ý làm lại từ branch base (R23b).
// - `board_outbox`: hàng chờ gửi, theo thứ tự `seq` (R25). `AUTOINCREMENT` để số đã dùng không lặp lại sau khi xoá dòng đã gửi.
// - `board_cache`: bản sao để xem, tải lại được (R24, R32).
import type { Migration } from '../migrate.ts';

export const migration008: Migration = {
  version: 8,
  name: '008_board',
  sql: /* sql */ `
CREATE TABLE board_link (
  claim_token TEXT PRIMARY KEY,
  session_id  TEXT UNIQUE REFERENCES sessions(id),
  project_id  TEXT NOT NULL REFERENCES projects(id),
  card_id     TEXT NOT NULL,
  attempt     INTEGER NOT NULL CHECK (attempt >= 1),
  created_at  INTEGER NOT NULL,
  closed_at   INTEGER
);
CREATE UNIQUE INDEX board_link_open ON board_link(card_id) WHERE closed_at IS NULL;
CREATE INDEX board_link_card ON board_link(card_id, attempt);

CREATE TABLE board_accept (
  card_id         TEXT PRIMARY KEY,
  project_id      TEXT NOT NULL REFERENCES projects(id),
  content_hash    TEXT NOT NULL,
  workflow_source TEXT NOT NULL,
  workflow_hash   TEXT NOT NULL,
  mode            TEXT NOT NULL CHECK (mode IN ('normal', 'from_base')),
  accepted_at     INTEGER NOT NULL
);

CREATE TABLE board_outbox (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  command_id TEXT NOT NULL UNIQUE,
  card_id    TEXT NOT NULL,
  body_json  TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  tries      INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);

CREATE TABLE board_cache (
  project_id TEXT PRIMARY KEY REFERENCES projects(id),
  epoch      TEXT NOT NULL,
  last_seq   INTEGER NOT NULL,
  board_json TEXT NOT NULL,
  fetched_at INTEGER NOT NULL
);
`,
};
