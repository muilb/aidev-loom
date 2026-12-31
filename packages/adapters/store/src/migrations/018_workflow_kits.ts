// Migration 018 (F05 R14, §6; T-05-55) — danh sách workflow mà AI đọc ra từ một kit, và việc đã làm tới đâu với từng mục. Không lưu nội dung file.
// - Khoá = câu trả lời mang danh sách đó: một chat đọc lại kit thì thêm dòng mới, dòng cũ giữ nguyên.
// - `files_json`: file của kit trong repo kèm mã băm lúc bắt đầu, để biết file nào đã đổi. `items_json`: trạng thái từng mục, đúng thứ tự.
import type { Migration } from '../migrate.ts';

export const migration018: Migration = {
  version: 18,
  name: '018_workflow_kits',
  sql: /* sql */ `
CREATE TABLE workflow_kits (
  session_id  TEXT NOT NULL REFERENCES sessions(id),
  step_run_id TEXT NOT NULL,
  turn        INTEGER NOT NULL CHECK (turn >= 0),
  files_json  TEXT NOT NULL,
  items_json  TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (session_id, step_run_id, turn)
);
`,
};
