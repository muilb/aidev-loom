// Provider + resolve giả (engine giả) cho chọn model của chat (F04 R6).
import type { AgentResolution, ModelInfo, ProviderStatus } from '@aidev/contracts';

const model = (id: string, alias: string): ModelInfo => ({
  id,
  alias,
  family: alias,
  capabilities: { structuredOutput: true, effort: ['low', 'medium', 'high'] },
  costTier: alias === 'opus' ? 'high' : 'mid',
});

export function fakeProvider(id: string, opts: { loggedIn?: boolean; models?: ModelInfo[] } = {}): ProviderStatus {
  return {
    manifest: {
      id,
      displayName: `provider.${id}`,
      roles: ['implementer', 'reviewer', 'planner', 'assistant'],
      capabilities: { write: true, readScope: 'enforced', resume: true, slashCommands: true, maxTurns: true, isolationLevels: ['A'] },
      auth: { methods: ['cli-login'], envKeys: [], loginHintKey: `provider.${id}.loginHint`, loginCommand: `${id} login` },
    },
    sdkVersion: '1.0.0',
    auth: { state: opts.loggedIn === false ? 'missing' : 'ok' },
    models: opts.models ?? [model(`${id}-sonnet-4`, 'sonnet'), model(`${id}-opus-4`, 'opus')],
    modelsError: null,
    turns: { running: 0, waiting: 0, maxConcurrent: 2 },
    rateLimitedUntil: null,
    rateLimited24h: 0,
  };
}

export function fakeChatResolution(patch: Partial<AgentResolution> = {}): AgentResolution {
  return { role: 'assistant', base: 'assistant', selected: { provider: 'claude', model: 'sonnet' }, skipped: [], remaining: [], ...patch };
}
