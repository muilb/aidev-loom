// @aidev/service-station-link — gọi trạm tin từ engine (F17, ADR-023): ghim chứng chỉ, gửi lệnh, nghe thay đổi, trạng thái nối.
// Tách từ `service-board`; không biết gì về bảng việc trong DB.
export const PACKAGE_NAME = '@aidev/service-station-link';
export { listenChanges, RETRY_MS, SILENCE_MS, STABLE_MS, type ChangeListener } from './changes.ts';
export { StationClient, StationFailure, type StationClientOptions, type StationProblem } from './client.ts';
export { type Connection, createConnection } from './connection.ts';
export { outgoing, type OutgoingCommand, outgoingJoin, outgoingNote, type OutgoingNote, storedCommand, storedName } from './outgoing.ts';
export { readStationCert, type PinnedCert } from './pin.ts';
export { createStationLessons, type LessonPorts, type SprintView, type StationLessons } from './station-lessons.ts';
export { boardFail, disconnected, refusedInput, refusedMove, toApiFailure, undelivered } from './problems.ts';
