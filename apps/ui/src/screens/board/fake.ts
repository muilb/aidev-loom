// Engine giả của bảng việc (F17 §6; T-17-18) cho dev server và test của làn giao diện; mã lỗi như 02 §13. Không giả: hàng chờ
// gửi, máy tự lấy việc.
import { createStore, queryHandlers, stationHandlers, type FakeBoardOptions } from './fake-store.ts';

/** Lệnh ghi thẻ và sprint thêm ở PR kế của T-17-18. */
export function createFakeBoard(opts: FakeBoardOptions = {}) {
  const s = createStore(opts);
  return { handlers: { ...queryHandlers(s), ...stationHandlers(s) }, setStatus: s.setStatus };
}
