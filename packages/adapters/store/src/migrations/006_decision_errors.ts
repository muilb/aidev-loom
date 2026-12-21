// Migration 006 — bốn cột của `decisions` (02 §10.1; Q1-F14-5): lỗi provider (HTTP status, `request-id`, ≤ 200 ký tự message đã
// che; F14 R8) và `cause` (lý do đi theo `on_uncertain`). Đều cho phép NULL: dòng cũ giữ nguyên, không backfill.
import type { Migration } from '../migrate.ts';

export const migration006: Migration = {
  version: 6,
  name: '006_decision_errors',
  sql: /* sql */ `
ALTER TABLE decisions ADD COLUMN error_status INTEGER;
ALTER TABLE decisions ADD COLUMN error_request_id TEXT;
ALTER TABLE decisions ADD COLUMN error_message TEXT;
ALTER TABLE decisions ADD COLUMN cause TEXT;
`,
};
