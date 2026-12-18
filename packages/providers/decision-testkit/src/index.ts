/** @aidev/decision-testkit — Bộ test contract cho decision provider. */
export const PACKAGE_NAME = '@aidev/decision-testkit';
export {
  CONTRACT_REQUEST,
  errorRequestId,
  EXPECTED_CODE,
  HTTP_CASES,
  isRetryableCase,
  MAX_ERROR_MESSAGE,
  MAX_RETRIES,
  RESOLVE_CASES,
  STATE_MARKER,
  TOTAL_TIMEOUT_MS,
} from './cases.ts';
export type { HttpCase, ResolveCase } from './cases.ts';
export { describeDecisionProviderContract, describeResolveDecision } from './contract.ts';
export type { ContractFeature, ContractStep, DecisionHarness, HarnessInstance } from './contract.ts';
