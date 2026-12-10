// kernel/runner — chạy workflow, step run (luồng A, docs/plans/phase1 README §4).
import type { KernelRouter } from '../services.ts';

export { stepRegistry } from './step-type.ts';
export type {
  AgentGateway, AgentTurnRequest, AgentTurnResult, StepContext, StepRegistry, StepResult, StepRunCause, StepSession, StepType,
} from './step-type.ts';

/** Đăng ký handler command / query của module (README §5). */
export function registerRunnerHandlers(_router: KernelRouter): void {}
