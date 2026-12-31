// Migration 016 — `sessions.archived_at` (F18 R19, T-18-12): lúc lưu trữ, vì hạn dọn đính kèm của chat tính từ đó. NULL = không ở mục lưu trữ.
// Session lưu trữ từ trước bản này: không biết lúc nào, nên lấy lúc nâng cấp, để hạn dọn chỉ có thể muộn hơn chứ không sớm hơn.
import type { Migration } from '../migrate.ts';

export const migration016: Migration = {
  version: 16,
  name: '016_session_archived_at',
  sql: /* sql */ `
ALTER TABLE sessions ADD COLUMN archived_at INTEGER;
UPDATE sessions SET archived_at = (CAST(strftime('%s', 'now') AS INTEGER) + 1) * 1000 WHERE archived = 1;
`,
};
