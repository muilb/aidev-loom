// Migration 007 — `step_runs.files_before` TEXT NULL (02 §10.1; F06 R7, T-06-59): file chưa commit của worktree ngay trước
// bước ghi (JSON đường dẫn → băm nội dung, `null` = đã xoá). Chạy tiếp bước dở so với mốc này để không tính file của bước
// ghi đứng trước. Step run cũ và bước không ghi: NULL. `ADD COLUMN` thêm ở cuối bảng.
import type { Migration } from '../migrate.ts';

export const migration007: Migration = {
  version: 7,
  name: '007_step_files_before',
  sql: /* sql */ `
ALTER TABLE step_runs ADD COLUMN files_before TEXT;
`,
};
