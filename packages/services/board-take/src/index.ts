// @aidev/service-board-take — máy tự lấy thẻ đã nhận (F17 R12, R13, R14, R17; ADR-024). Tách từ `service-board`.
// Đọc bảng và thẻ đã nhận qua hai cổng ở `ports.ts`; không biết `service-board` lưu chúng thế nào.
export const PACKAGE_NAME = '@aidev/service-board-take';
export type { AcceptedCards, FoundCard, ReadBoard } from './ports.ts';
export { createRunControl, type RunControl } from './run-control.ts';
export { createTaker, type Taker } from './taker.ts';
