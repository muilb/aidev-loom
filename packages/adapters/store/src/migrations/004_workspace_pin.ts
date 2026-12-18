// Migration 004 — `sessions.workspace_pin_json` TEXT NULL (F10 R1, §6; 02 §10.1; T-10-08, Owner chốt 2026-12-18):
// workspace chốt lúc tạo session (`WorkspacePinSchema`: base sau fetch, namespace, `git lfs`), ghi cùng transaction tạo
// session; worktree tạo từ đúng `baseSha` này khi session `running` lần đầu (lúc đó mới ghi `workspace_json`).
// Session cũ / không có worktree: NULL. `ADD COLUMN` thêm ở cuối bảng (không ảnh hưởng truy vấn đặt tên cột).
import type { Migration } from '../migrate.ts';

export const migration004: Migration = {
  version: 4,
  name: '004_workspace_pin',
  sql: /* sql */ `
ALTER TABLE sessions ADD COLUMN workspace_pin_json TEXT;
`,
};
