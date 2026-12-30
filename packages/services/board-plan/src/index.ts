// @aidev/service-board-plan — lập sprint trên máy người lập (F17 §4.7; ADR-031). Nơi duy nhất đọc, ghi `board_plan`; bảng việc và cửa gửi
// tới trạm đi qua cổng do `service-board` đưa vào.
// T-17-78 thêm `batch.ts` (gửi theo loạt, không biết sprint hay thẻ, để chat soạn thẻ dùng lại) và `send.ts` (đưa kế hoạch đi).
export const PACKAGE_NAME = '@aidev/service-board-plan';
export { createPlanStore, type PlanStore } from './store.ts';
