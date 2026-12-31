// Migration 010 — `board_accept.station_epoch`, `station_seq` (F17 R11, T-17-66): bảng của trạm mà người dùng đang thấy lúc nhận, gồm mã
// đợt dữ liệu và số thay đổi cuối. App so với lịch sử thẻ để biết thẻ có bị trả lại sau lần nhận không. NULL = nhận từ trước bản này,
// không so được nên phải nhận lại.
import type { Migration } from '../migrate.ts';

export const migration010: Migration = {
  version: 10,
  name: '010_board_accept_seq',
  sql: /* sql */ `
ALTER TABLE board_accept ADD COLUMN station_epoch TEXT;
ALTER TABLE board_accept ADD COLUMN station_seq INTEGER;
`,
};
