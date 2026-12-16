// Dữ liệu giả của provider / agent (F12 R5–R7, R10; 01 §3.3) trên engine giả. Engine thật: luồng B (T-12-04, T-12-05).
// Phase 1 chỉ có Claude; provider `codex` giả (`write: false`) chỉ dùng trong test lọc implementer (AC-12-10).
import {
  BUILTIN_SENSITIVE_PATTERNS,
  DEFAULT_POLICY,
  type AgentResolution,
  type AgentRole,
  type ApiName,
  type ApiOutput,
  type ApiParsedInput,
  type ProviderStatus,
} from '@aidev/contracts';

/** Handler engine giả, cùng dạng `FakeHandler` của dev/fake-engine.ts (khai lại để không tạo vòng import). */
type FakeHandlers = { [N in ApiName]: (input: ApiParsedInput<N>) => ApiOutput<N> };

const model = (id: string, alias: string, structuredOutput: boolean, costTier: 'low' | 'mid' | 'high') => ({
  id,
  alias,
  family: alias,
  capabilities: { structuredOutput, effort: ['low', 'medium', 'high'] as ('low' | 'medium' | 'high')[] },
  costTier,
});

export function fakeProvider(id: string, over: Partial<ProviderStatus> = {}, write = true): ProviderStatus {
  return {
    manifest: {
      id,
      displayName: `provider.${id}`,
      roles: write ? ['implementer', 'reviewer', 'planner', 'assistant'] : ['reviewer', 'planner', 'assistant'],
      capabilities: { write, readScope: write ? 'enforced' : 'none', resume: true, slashCommands: write, maxTurns: write, isolationLevels: ['A'] },
      auth: { methods: ['cli-login', 'env-key'], envKeys: [], loginHintKey: `provider.${id}.loginHint`, loginCommand: `${id} login` },
    },
    sdkVersion: '1.0.0',
    auth: { state: 'ok', method: 'cli-login' },
    models: [model('claude-opus-5-5', 'opus', true, 'high'), model('claude-sonnet-5-5', 'sonnet', true, 'mid'), model('claude-haiku-5-5', 'haiku', false, 'low')],
    modelsError: null,
    turns: { running: 0, waiting: 0, maxConcurrent: 2 },
    rateLimitedUntil: null,
    rateLimited24h: 0,
    ...over,
  };
}

const ROLES: AgentRole[] = ['implementer', 'reviewer', 'planner', 'assistant'];

export function fakeResolution(role: AgentRole, over: Partial<AgentResolution> = {}): AgentResolution {
  return { role, base: role, selected: { provider: 'claude', model: role === 'assistant' ? 'claude-sonnet-5-5' : 'claude-opus-5-5' }, skipped: [], remaining: [], ...over };
}

export interface FakeAgentsOptions {
  providers?: ProviderStatus[];
  resolutions?: AgentResolution[];
}

export interface FakeAgentsStore {
  readonly testCalls: Array<{ provider: string; model: string }>;
  handlers: Pick<FakeHandlers, 'providers.status' | 'agents.resolve' | 'isolation.status' | 'agent.testModel'>;
}

export function createFakeAgents(opts: FakeAgentsOptions = {}): FakeAgentsStore {
  const providers = opts.providers ?? [fakeProvider('claude')];
  const resolutions = opts.resolutions ?? ROLES.map((r) => fakeResolution(r));
  const testCalls: Array<{ provider: string; model: string }> = [];
  return {
    testCalls,
    handlers: {
      'providers.status': () => ({ items: providers }),
      'agents.resolve': () => ({ roles: resolutions }),
      'isolation.status': () => ({ level: 'A', supported: ['A'], sensitive: [...BUILTIN_SENSITIVE_PATTERNS], protectedPaths: [...DEFAULT_POLICY.protected_paths] }),
      'agent.testModel': ({ provider, model: m }) => {
        testCalls.push({ provider, model: m });
        const known = providers.some((p) => p.manifest.id === provider && p.models.some((x) => x.id === m || x.alias === m));
        return known
          ? { ok: true, model: m, latencyMs: 820, error: null, usage: { input: 12, output: 3 } }
          : { ok: false, model: null, latencyMs: 400, error: { code: 'model_unavailable', message: 'model not found' }, usage: null };
      },
    },
  };
}
