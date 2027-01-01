// Migration 020 (F15 R37, F17 R50; T-17-100) — gửi ghi nhớ tạm lên trạm.
// - `memory_notes.auto_send`: ghi ngay lúc bước chạy. `ok` = được tự gửi; chữ khác = mã lý do ở lại máy, để màn hình nói được vì sao. NULL (mọi
//   dòng có từ trước) = không biết, nên không tự gửi. Không có CHECK: thêm một lý do thì không phải dựng lại bảng.
// - `board_link.sprint_id`: sprint của thẻ lúc session bắt đầu. NULL = thẻ không ở sprint nào, hoặc lần giữ từ trước bản này.
// - `board_note_outbox`: hàng chờ riêng, để ghi nhớ không chặn tiến độ của thẻ. `seq` như ở `board_outbox`; ghi nhớ bị xoá ở máy thì lệnh chưa gửi mất theo.
//   `by_user`: người dùng bấm "Đưa lên trạm"; 0 = app tự gửi.
import type { Migration } from '../migrate.ts';

export const migration020: Migration = {
  version: 20,
  name: '020_board_notes',
  sql: /* sql */ `
ALTER TABLE memory_notes ADD COLUMN auto_send TEXT;
ALTER TABLE board_link ADD COLUMN sprint_id TEXT;
CREATE TABLE board_note_outbox (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  command_id TEXT NOT NULL UNIQUE,
  note_id    TEXT NOT NULL REFERENCES memory_notes(id) ON DELETE CASCADE,
  input_json TEXT NOT NULL,
  by_user    INTEGER NOT NULL DEFAULT 0 CHECK (by_user IN (0, 1)),
  created_at INTEGER NOT NULL,
  tries      INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);
CREATE INDEX board_note_outbox_note ON board_note_outbox(note_id, seq);
`,
};
