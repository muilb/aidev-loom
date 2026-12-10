// Migration 002 — `agent_turns` thêm 2 cột theo 02 §10.1 (spec đợt 14, F06 R4 / R16):
// - `cost_usd_estimate` REAL NULL: chi phí ước tính của lượt (`costUsd` đã trừ mốc, 02 §5); NULL khi provider không báo.
//   Chỉ để hiển thị, budget tính theo token (02 §14.2).
// - `compactions` INTEGER NOT NULL DEFAULT 0: số lần nén context trong lượt.
// SQLite `ADD COLUMN` chỉ thêm ở cuối bảng: thứ tự cột vật lý khác thứ tự liệt kê trong 02 §10.1 (không ảnh hưởng truy vấn
// đặt tên cột). Bản ghi cũ: cost NULL, compactions 0.
import type { Migration } from '../migrate.ts';

export const migration002: Migration = {
  version: 2,
  name: '002_agent_turns_cost',
  sql: /* sql */ `
ALTER TABLE agent_turns ADD COLUMN cost_usd_estimate REAL;
ALTER TABLE agent_turns ADD COLUMN compactions INTEGER NOT NULL DEFAULT 0;
`,
};
