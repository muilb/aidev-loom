// Migration 017 (F10 R23, §6; T-10-64) — mỗi lần bấm "Đăng lên PR" một dòng, ghi trước khi gửi. Không lưu chữ đã đăng.
// - `id`: mã của lần bấm, nằm trong dòng ẩn cuối phần chung. `account`: tài khoản đã gửi, vì chỉ bản review của tài khoản đó mới tính là đã đăng.
// - `state`: `sending` = đang gửi, mỗi session tối đa một dòng; `unknown` = đã gửi mà chưa biết GitHub nhận hay chưa.
// - `finding_ids_json`: mã các finding trong lần đăng.
import type { Migration } from '../migrate.ts';

export const migration017: Migration = {
  version: 17,
  name: '017_pr_review_posts',
  sql: /* sql */ `
CREATE TABLE pr_review_posts (
  id               TEXT PRIMARY KEY,
  session_id       TEXT NOT NULL REFERENCES sessions(id),
  pr_url           TEXT NOT NULL,
  account          TEXT NOT NULL,
  state            TEXT NOT NULL CHECK (state IN ('sending', 'posted', 'unknown', 'failed')),
  review_url       TEXT,
  finding_ids_json TEXT NOT NULL,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  CHECK ((state = 'posted') = (review_url IS NOT NULL))
);
CREATE INDEX pr_review_posts_session ON pr_review_posts(session_id, updated_at);
CREATE UNIQUE INDEX pr_review_posts_sending ON pr_review_posts(session_id) WHERE state = 'sending';
`,
};
