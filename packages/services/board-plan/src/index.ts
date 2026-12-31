// @aidev/service-board-plan — lập sprint trên máy người lập (F17 §4.7; ADR-031). Nơi duy nhất đọc, ghi `board_plan`; bảng việc và cửa gửi
// tới trạm đi qua cổng do `service-board` đưa vào.
// `batch.ts` gửi theo loạt, không biết sprint hay thẻ, để chat soạn thẻ dùng lại; `send.ts` đưa kế hoạch đi. `service-board-drafts` dùng phần gửi và cổng gửi này (ADR-033).
export const PACKAGE_NAME = '@aidev/service-board-plan';
export { type BatchEnd, type BatchPort, type BatchResult, type BatchStep, runBatch } from './batch.ts';
export { type Accepted, createPlanSender, reasonOf, type SendPort } from './send.ts';
export { createPlanStore, type PlanStore } from './store.ts';
