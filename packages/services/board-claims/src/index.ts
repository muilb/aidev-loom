// @aidev/service-board-claims — máy này đang giữ thẻ nào, và báo gì lên trạm (F17 R15, R18, R25, INV-24; ADR-026). Tách từ `service-board`.
// Nơi duy nhất ghi `board_link` và `board_outbox`, trừ lúc ngắt trạm; không biết bảng việc và lần nhận, chúng đi qua cổng ở `ports.ts`.
export const PACKAGE_NAME = '@aidev/service-board-claims';
export { type Claim, type Claims, createClaims } from './claim.ts';
export { type ClaimLink, createLinks, IS_CLAIM, type Links } from './links.ts';
export { createOutbox, type LostBy, type Outbox } from './outbox.ts';
export type { AskStation, Returned } from './ports.ts';
export { createTrack, type Track } from './track.ts';
