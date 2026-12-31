// @aidev/service-board — phần nối trạm tin trong engine (F17, ADR-019 §2). Khung do T-17-05 tạo.
// Dựa vào `contracts`, API công khai của lõi và `service-station-link` (ADR-023); cổng tạo session, tin cậy, danh sách provider đi qua port do `engine-host` nối.
export const PACKAGE_NAME = '@aidev/service-board';
export { registerBoardHandlers } from './handlers.ts';
export type { BoardDeps, NewSession, PlacedPr, ReworkPort, SessionPort, WorkflowVersion } from './ports.ts';
