/** @aidev/decision-jev — Jev qua HTTP (profile typesafe | aimlapi) — package DUY NHẤT biết endpoint/khoá Jev. */
export const PACKAGE_NAME = '@aidev/decision-jev';
export { createJevProvider, DEFAULT_TIMEOUT_MS, JevDecisionProvider, manifestFor, MAX_RETRIES, MAX_STATE_CHARS } from './client.ts';
export type { JevOptions } from './client.ts';
export { codeForStatus, describeErrorBody, jevError, mapHttpError, MAX_ERROR_MESSAGE, redact, REQUEST_ID_HEADERS, requestIdOf } from './errors.ts';
export type { JevDecisionError } from './errors.ts';
export { AIMLAPI, LATEST_ALIAS, modelProblem, PINNED_MODEL, profileById, TYPESAFE } from './profiles.ts';
export type { JevProfile, JevProfileId } from './profiles.ts';
export { buildBody, parseResponse } from './wire.ts';
