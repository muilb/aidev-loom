/** @aidev/decision-testkit — Bộ test contract cho decision provider. */
export const PACKAGE_NAME = '@aidev/decision-testkit';
export { CONTRACT_REQUEST, EXPECTED_CODE, isRetryableCase, RESOLVE_CASES } from './cases.ts';
export type { HttpCase, ResolveCase } from './cases.ts';
export { describeDecisionProviderContract, describeResolveDecision } from './contract.ts';
export type { ContractStep, DecisionHarness, HarnessInstance } from './contract.ts';
