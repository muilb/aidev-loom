/** @aidev/steps — Step type built-in. 01 §3. */
import type { StepType } from '@aidev/kernel';
import { agentStep } from './agent/index.ts';

export const PACKAGE_NAME = '@aidev/steps';
export { AGENT_DEFAULTS, agentStep, failReason, runAgentStep } from './agent/index.ts';
export type { AgentStepConfig, AgentStepOutput } from './agent/index.ts';
export { firstMessage, systemAppendFor } from './agent/prompt.ts';

/** Mọi step type built-in Phase 1 — engine-host đăng ký vào `StepRegistry`. */
export const BUILTIN_STEP_TYPES: readonly StepType[] = [agentStep as unknown as StepType];
