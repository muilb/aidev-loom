// @aidev/event-log (ADR-038) — event bus, chuỗi hash + HMAC, transaction + outbox (02 §10.2, F13 R1–R4b, ADR-007, INV-03).
export { createEventBus } from './bus.ts';
export type { EventBus, EventListener } from './bus.ts';
export { canonical, computeHash, computeMac, rotationProof, toKeyring } from './chain.ts';
export type { EventRow, Keyring } from './chain.ts';
export { AuditError, auditApiError, auditUnavailable, createEventLog, encodeEvent, toView } from './event-log.ts';
export type { AuditAnchor, AuditErrorCode, Emit, EventInput, EventLog, EventLogOptions } from './event-log.ts';
export { EVENT_FIELD_MAX_BYTES, EVENT_TEXT_CUT, eventFiles, eventText, fitEventLists } from './fit.ts';
export { createVerifier, readEventRows, verifyEvents } from './verify.ts';
export type { BreakReason, Verifier, VerifyResult } from './verify.ts';
