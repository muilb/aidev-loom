// Step type `agent` (F06, 02 §4) — Phase 1: một lượt agent qua `ctx.agents` (kernel resolve agent, áp budget, guard,
// ghi transcript). Bước `loop: input` (chat): lượt 1 = prompt đã render, lượt sau = tin nhắn người dùng (F04 R3).
import { AgentStepWithSchema, type AgentStep, type StepRunReason } from '@aidev/contracts';
import type { AgentTurnResult, StepContext, StepResult, StepType } from '@aidev/kernel';
import { runTurnWithRetry } from './errors.ts';
import { firstMessage, systemAppendFor } from './prompt.ts';

export type AgentStepConfig = AgentStep['with'];

/** Output của lượt (F06 R7). `filesChanged` rỗng ở Phase 1 (chat không ghi). */
export interface AgentStepOutput {
  finalText: string;
  structured?: unknown;
  sdkSessionId: string;
  filesChanged: string[];
}

export const AGENT_DEFAULTS = { timeoutMin: 60, resumable: true, writes: false, maxTurns: 50 } as const;

/** Mã lỗi provider → `reason` của step run (02 §13, F06 R5). */
export function failReason(code: Exclude<AgentTurnResult, { ok: true }>['code']): StepRunReason {
  switch (code) {
    case 'auth':
      return 'provider_auth';
    case 'quota':
    case 'rate_limited':
      return 'agent_quota';
    case 'model_unavailable':
      return 'agent_model_unavailable';
    case 'max_turns':
      return 'max_turns';
    case 'budget_exceeded':
      return 'budget_exceeded';
    case 'schema':
      return 'output_invalid';
    case 'internal':
      return 'internal_error';
    default:
      return 'step_failed';
  }
}

export async function runAgentStep(ctx: StepContext<AgentStepConfig>): Promise<StepResult<AgentStepOutput>> {
  const cfg = ctx.config;
  const loop = ctx.step.loop === 'input';
  // Lượt của người dùng = có tin nhắn đang chờ (kể cả khi lượt đầu đã bị Dừng trước khi xong, F04 R5).
  const userTurn = loop && ctx.turn.input !== null;
  if (!userTurn && cfg.prompt === undefined) return { status: 'failed', reason: 'config_error', findings: [], message: 'prompt_file chưa hỗ trợ ở Phase 1' };
  const prompt = userTurn ? (ctx.turn.input ?? '') : (cfg.prompt ?? '');
  const res = await runTurnWithRetry(ctx, {
    role: cfg.role,
    profile: cfg.profile,
    prompt: firstMessage({ prompt }),
    systemAppend: systemAppendFor(cfg.role, cfg.profile),
    ...(cfg.effort ? { effort: cfg.effort } : {}),
    maxTurns: cfg.max_turns ?? AGENT_DEFAULTS.maxTurns,
    timeoutMin: ctx.step.timeout ?? AGENT_DEFAULTS.timeoutMin,
    continueSession: loop,
    ...(loop ? { userText: prompt } : {}),
  });
  if (!res.ok) return { status: 'failed', reason: failReason(res.code), findings: [], message: res.message };
  return {
    status: 'passed',
    output: { finalText: res.finalText, sdkSessionId: res.sdkSessionId, filesChanged: [], ...(res.structured !== undefined ? { structured: res.structured } : {}) },
  };
}

export const agentStep: StepType<AgentStepConfig, AgentStepOutput> = {
  id: 'agent',
  parseConfig: (raw) => AgentStepWithSchema.parse(raw),
  defaults: { timeoutMin: AGENT_DEFAULTS.timeoutMin, resumable: AGENT_DEFAULTS.resumable, writes: AGENT_DEFAULTS.writes },
  run: runAgentStep,
};
