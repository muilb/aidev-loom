// Migration 013 — `finding_occurrences.reporter` (F07 R5): khoá của reviewer trong bước (`review#1`); rỗng = check, policy và dữ liệu cũ.
// Khoá chính thêm cột này để hai reviewer cùng báo một finding trong một step run có hai dòng. SQLite không đổi được khoá chính, nên dựng
// lại bảng. Không bảng nào trỏ tới `finding_occurrences`.
import type { Migration } from '../migrate.ts';

export const migration013: Migration = {
  version: 13,
  name: '013_review',
  sql: /* sql */ `
CREATE TABLE finding_occurrences_new (
  finding_id  TEXT NOT NULL REFERENCES findings(id),
  step_run_id TEXT NOT NULL REFERENCES step_runs(id),
  reporter    TEXT NOT NULL DEFAULT '',
  severity    TEXT NOT NULL,
  raw_json    TEXT,
  PRIMARY KEY (finding_id, step_run_id, reporter)
);
INSERT INTO finding_occurrences_new (finding_id, step_run_id, severity, raw_json)
  SELECT finding_id, step_run_id, severity, raw_json FROM finding_occurrences;
DROP TABLE finding_occurrences;
ALTER TABLE finding_occurrences_new RENAME TO finding_occurrences;
CREATE INDEX finding_occurrences_step_run ON finding_occurrences(step_run_id);
`,
};
