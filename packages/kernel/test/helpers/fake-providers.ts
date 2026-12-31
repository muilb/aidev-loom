// Provider giả cho test agents (kernel không import provider cụ thể — 01 §3.1).
import type { AgentEvent, AgentProvider, AgentRunInput, AuthStatus, ModelInfo, ProviderManifest } from '@aidev/contracts';

export const fakeModel = (id: string, alias: string, over: Partial<ModelInfo['capabilities']> & { family?: string } = {}): ModelInfo => ({
  id,
  alias,
  family: over.family ?? id,
  capabilities: { structuredOutput: over.structuredOutput ?? true, effort: over.effort ?? ['low', 'medium', 'high'] },
  costTier: 'mid',
});

export interface FakeProvider extends AgentProvider {
  auth: AuthStatus | Error;
  models: ModelInfo[] | Error;
  runs: AgentRunInput[];
  /** Event phát ra mỗi lần `run`. */
  script: AgentEvent[];
}

export function fakeProvider(id: string, over: Partial<ProviderManifest> = {}, models: ModelInfo[] = []): FakeProvider {
  const self: FakeProvider = {
    auth: { state: 'ok', method: 'cli-login' },
    models,
    runs: [],
    script: [],
    manifest: {
      id,
      displayName: `provider.${id}`,
      roles: ['implementer', 'reviewer', 'planner', 'assistant'],
      capabilities: { write: true, readScope: 'enforced', resume: true, slashCommands: true, maxTurns: true, isolationLevels: ['A'], prSource: true },
      auth: { methods: ['cli-login', 'env-key'], envKeys: [], loginHintKey: `provider.${id}.loginHint`, loginCommand: `${id} login` },
      ...over,
    },
    listModels: () => (self.models instanceof Error ? Promise.reject(self.models) : Promise.resolve(self.models)),
    authStatus: () => (self.auth instanceof Error ? Promise.reject(self.auth) : Promise.resolve(self.auth)),
    async *run(input) {
      self.runs.push(input);
      for (const e of self.script) yield e;
    },
  };
  return self;
}

/** Claude giả: opus + sonnet (01 §3.3). */
export const claudeLike = () =>
  fakeProvider('claude', {}, [
    fakeModel('claude-opus-x', 'opus', { family: 'claude-opus' }),
    fakeModel('claude-sonnet-x', 'sonnet', { family: 'claude-sonnet' }),
  ]);

/** Codex giả: không ghi file, không ép phạm vi đọc. */
export const codexLike = () =>
  fakeProvider(
    'codex',
    {
      roles: ['reviewer', 'planner', 'assistant'],
      capabilities: { write: false, readScope: 'none', resume: true, slashCommands: false, maxTurns: false, isolationLevels: ['A'] },
      auth: { methods: ['env-key'], envKeys: ['OPENAI_API_KEY'], loginHintKey: 'provider.codex.loginHint', loginCommand: 'codex login' },
    },
    [fakeModel('gpt-x', 'default', { family: 'gpt' })],
  );
