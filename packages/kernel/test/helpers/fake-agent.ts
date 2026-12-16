// Provider giả theo kịch bản + step type `agent` tối giản cho test kernel (kernel không import providers / steps).
import {
  AgentStepWithSchema, type AgentEvent, type AgentProvider, type AgentRunInput, type ModelInfo, type ProviderManifest,
} from '@aidev/contracts';
import type { StepType } from '../../src/runner/index.ts';

export type Turn = (input: AgentRunInput) => AsyncIterable<AgentEvent> | AgentEvent[];

export const FAKE_MODELS: ModelInfo[] = [
  { id: 'fake-large', alias: 'large', family: 'fake-large', capabilities: { structuredOutput: true, effort: ['low', 'medium', 'high'] }, costTier: 'high' },
  { id: 'fake-small', alias: 'small', family: 'fake-small', capabilities: { structuredOutput: false, effort: [] }, costTier: 'low' },
];

export function manifest(id: string): ProviderManifest {
  return {
    id, displayName: `provider.${id}`, roles: ['implementer', 'reviewer', 'planner', 'assistant'],
    capabilities: { write: true, readScope: 'enforced', resume: true, slashCommands: false, maxTurns: true, isolationLevels: ['A'] },
    auth: { methods: ['env-key'], envKeys: [], loginHintKey: 'provider.fake.loginHint' },
  };
}

export interface ScriptedProvider extends AgentProvider {
  inputs: AgentRunInput[];
  /** Thêm lượt kế tiếp vào kịch bản. */
  push(...turns: Turn[]): void;
}

/** Mỗi lần `run` lấy lượt kế trong kịch bản; hết kịch bản → trả lời mặc định. */
export function scriptedProvider(id = 'fake', turns: Turn[] = []): ScriptedProvider {
  const queue = [...turns];
  const inputs: AgentRunInput[] = [];
  let n = 0;
  return {
    manifest: manifest(id),
    inputs,
    push: (...t) => queue.push(...t),
    listModels: () => Promise.resolve(FAKE_MODELS),
    authStatus: () => Promise.resolve({ state: 'ok' }),
    async *run(input) {
      inputs.push(input);
      n++;
      const turn = queue.shift() ?? (() => reply(`trả lời ${n}`, { sdk: `sdk-${id}` }));
      yield* turn(input);
    },
  };
}

export interface ReplyOpts {
  sdk?: string;
  /** `session_total` cộng dồn của phiên SDK (02 §5). */
  total?: { input: number; output: number; cacheRead?: number; cacheWrite?: number; costUsd?: number };
  calls?: { input: number; output: number; cacheRead?: number }[];
  before?: AgentEvent[];
}

export function reply(text: string, o: ReplyOpts = {}): AgentEvent[] {
  const total = o.total ?? { input: 100, output: 10 };
  const calls = o.calls ?? [{ input: total.input, output: total.output, cacheRead: total.cacheRead ?? 0 }];
  return [
    ...(o.before ?? []),
    { type: 'text', text },
    ...calls.map((c): AgentEvent => ({ type: 'usage', scope: 'call', input: c.input, output: c.output, cacheRead: c.cacheRead ?? 0, cacheWrite: 0 })),
    {
      type: 'usage', scope: 'session_total', input: total.input, output: total.output, cacheRead: total.cacheRead ?? 0, cacheWrite: total.cacheWrite ?? 0,
      ...(total.costUsd !== undefined ? { costUsd: total.costUsd } : {}),
    },
    { type: 'done', sdkSessionId: o.sdk ?? 'sdk-1', finalText: text },
  ];
}

/** Lượt chạy tới khi bị abort rồi trả `aborted` (Dừng lượt / huỷ). */
export function hang(onStart?: () => void): Turn {
  return async function* (input) {
    onStart?.();
    yield { type: 'text', text: 'đang nghĩ…' };
    yield { type: 'usage', scope: 'call', input: 50, output: 5, cacheRead: 0, cacheWrite: 0 };
    await new Promise<void>((resolve) => {
      if (input.signal.aborted) return resolve();
      input.signal.addEventListener('abort', () => resolve(), { once: true });
    });
    yield { type: 'error', code: 'aborted', message: 'aborted', retryable: false };
  };
}

export function fail(code: Extract<AgentEvent, { type: 'error' }>['code'], message: string = code, retryAfterMs?: number): Turn {
  return () => [
    { type: 'usage', scope: 'call', input: 10, output: 0, cacheRead: 0, cacheWrite: 0 },
    { type: 'error', code, message, retryable: code === 'transient' || code === 'rate_limited', ...(retryAfterMs !== undefined ? { retryAfterMs } : {}) },
  ];
}

/** Step type `agent` tối giản (bản thật ở @aidev/steps). */
export const TEST_AGENT_STEP: StepType = {
  id: 'agent',
  parseConfig: (raw) => AgentStepWithSchema.parse(raw),
  defaults: { timeoutMin: 60, resumable: true, writes: false },
  async run(ctx) {
    const cfg = ctx.config as { role: string; profile: 'chat'; prompt: string };
    const loop = ctx.step.loop === 'input';
    const prompt = loop && ctx.turn.input !== null ? ctx.turn.input : cfg.prompt;
    const r = await ctx.agents.run({
      role: cfg.role, profile: cfg.profile, prompt, maxTurns: 10, timeoutMin: 1, continueSession: loop, ...(loop ? { userText: prompt } : {}),
    });
    if (r.ok) return { status: 'passed', output: { finalText: r.finalText } };
    // Như `failReason` của steps/agent cho các mã test kernel cần phân biệt.
    const reason = r.code === 'budget_exceeded' ? 'budget_exceeded' : r.code === 'auth' ? 'provider_auth' : r.code === 'internal' ? 'internal_error' : 'step_failed';
    return { status: 'failed', reason, findings: [], message: r.message };
  },
};
