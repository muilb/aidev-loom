// Migration 009 — `board_link.asking_mark` TEXT NULL (F17 R15, INV-24): lần xin giữ thẻ chưa rõ kết quả có cột riêng, thay cho tiền tố
// `pending:` trong khoá. Có giá trị = đang xin: `claim_token` là mã lệnh đã gửi, `asking_mark` là dấu của yêu cầu sẽ giao cho agent (rỗng
// = việc tự làm). NULL = một lần giữ, `claim_token` là mã giữ trạm cấp. Dòng `pending:<mã lệnh>:<dấu>` cũ được đổi sang dạng mới, để
// lần xin dở dang trước khi cập nhật app vẫn gỡ được.
import type { Migration } from '../migrate.ts';

export const migration009: Migration = {
  version: 9,
  name: '009_board_asking',
  sql: /* sql */ `
ALTER TABLE board_link ADD COLUMN asking_mark TEXT;
UPDATE board_link SET asking_mark = substr(claim_token, 36), claim_token = substr(claim_token, 9, 26) WHERE claim_token LIKE 'pending:%';
`,
};
