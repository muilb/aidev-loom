// Migration 015 (F18 R17, §6; T-18-05) — ảnh và file chữ đã gửi. Nội dung ở `<AIDEV_HOME>/sessions/<session_id>/inputs/<hash>`; DB chỉ giữ mô tả.
// - `message_no`: NULL = theo yêu cầu của session (trường hợp A); từ 1 = theo tin thứ mấy của chat (trường hợp B).
// - `encoding`: bảng mã đã dùng để đọc file gốc; file đang giữ luôn là UTF-8. `masked`: số chỗ đã che.
// - `state`: `cleaned` = file đã dọn (R19), dòng ở lại để hội thoại còn tên và cỡ.
import type { Migration } from '../migrate.ts';

export const migration015: Migration = {
  version: 15,
  name: '015_session_inputs',
  sql: /* sql */ `
CREATE TABLE session_inputs (
  id         TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id),
  message_no INTEGER CHECK (message_no >= 1),
  position   INTEGER NOT NULL CHECK (position >= 0),
  kind       TEXT NOT NULL CHECK (kind IN ('image', 'text')),
  name       TEXT NOT NULL,
  media_type TEXT NOT NULL,
  bytes      INTEGER NOT NULL,
  chars      INTEGER,
  width      INTEGER,
  height     INTEGER,
  encoding   TEXT,
  masked     INTEGER,
  hash       TEXT NOT NULL,
  state      TEXT NOT NULL CHECK (state IN ('kept', 'cleaned')),
  created_at INTEGER NOT NULL,
  CHECK (CASE kind WHEN 'image' THEN width IS NOT NULL AND height IS NOT NULL ELSE chars IS NOT NULL AND masked IS NOT NULL AND encoding IS NOT NULL END)
);
CREATE UNIQUE INDEX session_inputs_order ON session_inputs(session_id, COALESCE(message_no, 0), position);
`,
};
