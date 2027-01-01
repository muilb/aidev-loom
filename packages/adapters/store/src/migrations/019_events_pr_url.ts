// Migration 019 (F10 R8b; T-10-51) — tìm phiên đã tạo hoặc cập nhật một PR theo link mà không đọc mọi event PR của máy.
// Chỉ chứa event PR nên event khác ghi như cũ. `json_valid`: một dòng hỏng (DB bị sửa tay) không được làm hỏng lần nâng cấp.
// Câu hỏi phải có đúng hai điều kiện của `WHERE` thì SQLite mới dùng chỉ mục (`kernel/src/runner/pr-block.ts`).
import type { Migration } from '../migrate.ts';

export const migration019: Migration = {
  version: 19,
  name: '019_events_pr_url',
  sql: /* sql */ `
CREATE INDEX events_pr_url ON events(json_extract(payload_json, '$.url'), session_id)
  WHERE type IN ('pr_created', 'pr_updated') AND json_valid(payload_json);
`,
};
