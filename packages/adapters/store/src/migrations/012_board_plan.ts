// Migration 012 — `board_plan` (F17 R37, ADR-031): kế hoạch sprint đang soạn trên máy người lập, mỗi project một dòng.
// - `rev`: số bản, tăng sau mỗi lần lưu hoặc bỏ. `plan_json` NULL = đã bỏ bản nháp; dòng giữ lại chỉ để số bản không lặp.
// - `send_json`: lần đưa kế hoạch đi gần nhất, gồm mã của từng lệnh (R41). NULL = chưa đưa lần nào.
// - `member_id`: người đã nối trạm lúc lưu; nối lại với người hoặc trạm khác thì bản nháp này bị xoá (R37).
import type { Migration } from '../migrate.ts';

export const migration012: Migration = {
  version: 12,
  name: '012_board_plan',
  sql: /* sql */ `
CREATE TABLE board_plan (
  project_id TEXT PRIMARY KEY REFERENCES projects(id),
  rev        INTEGER NOT NULL CHECK (rev >= 1),
  plan_json  TEXT,
  send_json  TEXT,
  updated_at INTEGER NOT NULL,
  member_id  TEXT
);
`,
};
