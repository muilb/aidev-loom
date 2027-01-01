// Migration 021 (F15 R47; ADR-046; T-15-40) — token của lượt "Nhờ AI gom nhóm". Lượt này không thuộc session hay bước nào nên không vào được
// `agent_turns`. Chỉ số đếm và mã lỗi, không có chữ của ghi nhớ hay câu trả lời.
import type { Migration } from '../migrate.ts';

export const migration021: Migration = {
  version: 21,
  name: '021_memory_group_runs',
  sql: /* sql */ `
CREATE TABLE memory_group_runs (
  id            TEXT PRIMARY KEY,
  project_id    TEXT NOT NULL REFERENCES projects(id),
  provider      TEXT NOT NULL,
  model         TEXT NOT NULL,
  input_tokens  INTEGER NOT NULL,
  output_tokens INTEGER NOT NULL,
  cache_read    INTEGER NOT NULL,
  cache_write   INTEGER NOT NULL,
  error_code    TEXT,
  created_at    INTEGER NOT NULL
);
CREATE INDEX memory_group_runs_created ON memory_group_runs(created_at);
`,
};
