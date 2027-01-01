/** @aidev/steps — Step type built-in. 01 §3. */
import type { StepType } from '@aidev/kernel';
import { agentStep } from './agent/index.ts';
import { approvalStep } from './approval/index.ts';
import { checkStep } from './check/index.ts';
import { decideStep } from './decide/index.ts';
import { gitCommitStep } from './git-commit/index.ts';
import { gitPrStep } from './git-pr/index.ts';
import { inputStep } from './input/index.ts';
import { policyStep } from './policy/index.ts';
import { reviewStep } from './review/index.ts';

export const PACKAGE_NAME = '@aidev/steps';
export { AGENT_DEFAULTS, agentStep, failReason, runAgentStep } from './agent/index.ts';
export type { AgentStepConfig, AgentStepOutput } from './agent/index.ts';
export { RATE_LIMIT_CAP_MS, RATE_LIMIT_FIRST_MS, runTurnWithRetry, TRANSIENT_BACKOFF_MS } from './agent/errors.ts';
export { clipBytes, FEEDBACK_MAX_BYTES, feedbackLines, findingLine, firstMessage, systemAppendFor } from './agent/prompt.ts';
export { checkStep, runCheckStep } from './check/index.ts';
export { gitCommitStep, runGitCommitStep } from './git-commit/index.ts';
export { gitPrStep, runGitPrStep } from './git-pr/index.ts';
export { policyStep, runPolicyStep } from './policy/index.ts';
export { evaluatePolicy, needsContent, policyGlob } from './policy/rules.ts';
// F09 (T-09-06): `approval`, `input`.
export { approvalKindOf, approvalStep, runApprovalStep, SCOPE_DRIFT_THRESHOLD, type ScopeDiffCapable, type ScopeDiffPort, scopeDriftOf, type ScopeDrift, type ScopeHint } from './approval/index.ts';
export { contextGlob } from './review/context.ts';
export { hideLfsPointers } from './review/lfs.ts';
export { stillOpen } from './review/resolved.ts';
export { samePairs } from './review/same.ts';
export { inputStep, runInputStep } from './input/index.ts';
// F07 (T-07-09).
export { reviewStep, runReviewStep } from './review/index.ts';
// F14 (T-14-08).
export { decideStep, runDecideStep } from './decide/index.ts';

/**
 * Mọi step type built-in — engine-host đăng ký vào `StepRegistry`. Phase 2 (02 §4): `agent`, `check` (T-08-05),
 * `git.commit` (T-10-10), `policy` (T-08-08), `approval`, `input` (T-09-06), `git.pr` (T-10-11), `decide` (T-14-08). Phase 3: `review` (T-07-09).
 */
export const BUILTIN_STEP_TYPES: readonly StepType[] = [
  agentStep as unknown as StepType,
  checkStep as unknown as StepType,
  policyStep as unknown as StepType,
  approvalStep as unknown as StepType,
  inputStep as unknown as StepType,
  gitCommitStep as unknown as StepType,
  gitPrStep as unknown as StepType,
  decideStep as unknown as StepType,
  reviewStep as unknown as StepType,
];
