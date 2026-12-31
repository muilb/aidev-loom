/** @aidev/provider-testkit — Bộ test contract dùng chung cho mọi agent provider (01 §3.3, 02 §17). */
export const PACKAGE_NAME = '@aidev/provider-testkit';
export { ABORT_BUDGET_MS, providerContract } from './contract.ts';
export type { ContractCase } from './case.ts';
export type { ContractHarness, ErrorCase, ProfileEffect } from './contract.ts';
export type { ImageSupport } from './images.ts';
export { assertTurnInvariants, runTurn, terminalOf, totalUsage } from './turn.ts';
export type { RunTurnOptions, TurnResult } from './turn.ts';
export { defaultSanitizeContext, hydrate, parseJsonl, replay, ReplayAbortError, sanitize, toJsonl } from './fixtures.ts';
export type { SanitizeContext } from './fixtures.ts';

/** Chế độ thật chỉ khi `AIDEV_REAL=1` (tốn token, cần đăng nhập). `pnpm test` mặc định offline. */
export function realMode(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env['AIDEV_REAL'] === '1';
}

/** Ghi lại fixture từ lượt thật khi `AIDEV_RECORD=1` (kèm `AIDEV_REAL=1`). */
export function recordMode(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return realMode(env) && env['AIDEV_RECORD'] === '1';
}
