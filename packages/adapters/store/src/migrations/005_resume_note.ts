// Migration 005 — `sessions.resume_note` TEXT NULL (02 §2.5, §10.1; T-06-13): ghi chú của `session.resume({note})`, chờ
// bước agent kế tiếp nhận vào prompt (F06 R1); lõi xoá khi bước agent đó chạy xong lượt. Không có ghi chú chờ: NULL.
// `ADD COLUMN` thêm ở cuối bảng (không ảnh hưởng truy vấn đặt tên cột).
import type { Migration } from '../migrate.ts';

export const migration005: Migration = {
  version: 5,
  name: '005_resume_note',
  sql: /* sql */ `
ALTER TABLE sessions ADD COLUMN resume_note TEXT;
`,
};
