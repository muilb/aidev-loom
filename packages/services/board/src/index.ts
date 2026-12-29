// @aidev/service-board — phần nối trạm tin trong engine (F17, ADR-019 §2). Khung do T-17-05 tạo.
// Chỉ dựa vào `contracts` và API công khai của lõi; cổng tạo session, tin cậy, danh sách provider đi qua port do `engine-host` nối.
export const PACKAGE_NAME = '@aidev/service-board';
export { listenChanges, RETRY_MS, SILENCE_MS, STABLE_MS, type ChangeListener } from './changes.ts';
export { StationClient, StationFailure, type StationClientOptions, type StationProblem } from './client.ts';
export { readStationCert, type PinnedCert } from './pin.ts';
export { registerBoardHandlers } from './handlers.ts';
export type { BoardDeps, NewSession, SessionPort, WorkflowVersion } from './ports.ts';
