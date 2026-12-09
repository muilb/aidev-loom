/** @aidev/decision-jev — Jev qua HTTP (profile typesafe | aimlapi) — package DUY NHẤT biết endpoint/khoá Jev. */
export const PACKAGE_NAME = '@aidev/decision-jev';
export { createJevProvider, DEFAULT_TIMEOUT_MS, JevDecisionProvider, manifestFor, MAX_RETRIES, MAX_STATE_CHARS } from './client.ts';
export type { JevOptions } from './client.ts';
export { codeForStatus, describeErrorBody, mapHttpError, redact } from './errors.ts';
export { AIMLAPI, profileById, TYPESAFE } from './profiles.ts';
export type { JevProfile, JevProfileId } from './profiles.ts';
export { buildBody, parseResponse } from './wire.ts';
