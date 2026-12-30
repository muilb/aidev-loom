// Migration 014 — `board_accept.pr_head` (F17 R23, T-10-41): commit cuối của PR mà người dùng thấy lúc nhận lần sửa tiếp trong PR đó. Lúc bắt
// đầu mà PR có thêm commit của người khác thì phải nhận lại. NULL = mở PR mới, không phải lần sửa, hoặc nhận từ trước bản này.
import type { Migration } from '../migrate.ts';

export const migration014: Migration = {
  version: 14,
  name: '014_board_accept_pr_head',
  sql: /* sql */ `
ALTER TABLE board_accept ADD COLUMN pr_head TEXT;
`,
};
