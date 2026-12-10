import { describe, expect, it } from 'vitest';
import type { AgentProvider, ModelInfo, ProviderManifest } from '@aidev/contracts';
import { createProviderRegistry } from '../src/index.ts';

// Provider tối thiểu ngay trong test: kernel không được import provider cụ thể (01 §3.1).
const model = (id: string, alias: string, structuredOutput: boolean): ModelInfo => ({
  id,
  alias,
  family: id,
  capabilities: { structuredOutput, effort: ['low', 'high'], contextTokens: 1000 },
  costTier: 'mid',
});

function stub(id: string, over: Partial<ProviderManifest> = {}, models: ModelInfo[] | Error = []): AgentProvider & { listCalls: number } {
  const self = {
    listCalls: 0,
    manifest: {
      id,
      displayName: `provider.${id}`,
      roles: ['implementer', 'reviewer', 'planner', 'assistant'],
      capabilities: { write: true, readScope: 'enforced', resume: true, slashCommands: false, maxTurns: false, isolationLevels: ['A'] },
      auth: { methods: ['env-key'], envKeys: [], loginHintKey: 'provider.x.loginHint' },
      ...over,
    } satisfies ProviderManifest,
    listModels() {
      self.listCalls++;
      return models instanceof Error ? Promise.reject(models) : Promise.resolve(models);
    },
    authStatus: () => Promise.resolve({ state: 'ok' as const }),
    // eslint-disable-next-line require-yield
    async *run() {
      throw new Error('không dùng');
    },
  };
  return self;
}

const writer = () => stub('alpha', {}, [model('alpha-big', 'big', true), model('alpha-small', 'small', false)]);
const reader = () =>
  stub('beta', { roles: ['reviewer', 'planner', 'assistant'], capabilities: { write: false, readScope: 'none', resume: true, slashCommands: false, maxTurns: false, isolationLevels: ['A'] } }, [
    model('beta-1', 'one', true),
  ]);

describe('kernel — ProviderRegistry (01 §3.3, S9)', () => {
  it('đăng ký, liệt kê manifest; từ chối trùng id và manifest sai', () => {
    const r = createProviderRegistry();
    r.register(writer());
    r.register(reader());
    expect(r.manifests().map((m) => m.id)).toEqual(['alpha', 'beta']);
    expect(r.get('beta')?.manifest.capabilities.write).toBe(false);
    expect(() => r.register(writer())).toThrow(/đã đăng ký/);
    expect(() => r.register(stub('Bad Id'))).toThrow();
  });

  it('từ chối manifest tự mâu thuẫn: nhận implementer mà write = false', () => {
    const r = createProviderRegistry();
    const bad = stub('gamma', { capabilities: { write: false, readScope: 'none', resume: false, slashCommands: false, maxTurns: false, isolationLevels: ['A'] } });
    expect(() => r.register(bad)).toThrow(/write = false/);
  });

  it('chấp nhận cặp thoả cả hai tầng; alias đổi sang id thật', async () => {
    const r = createProviderRegistry();
    r.register(writer());
    const ok = await r.assign('implementer', { provider: 'alpha', model: 'small' });
    expect(ok.model.id).toBe('alpha-small');
    expect((await r.check('reviewer', { provider: 'alpha', model: 'alpha-big', effort: 'high' })).ok).toBe(true);
  });

  it.each([
    ['implementer', { provider: 'beta', model: 'one' }, 'role_not_supported'],
    ['reviewer', { provider: 'alpha', model: 'small' }, 'model_capability'],
    ['planner', { provider: 'alpha', model: 'nope' }, 'model_not_found'],
    ['planner', { provider: 'zeta', model: 'x' }, 'unknown_provider'],
    ['planner', { provider: 'alpha', model: 'big', effort: 'medium' }, 'effort_unsupported'],
  ] as const)('từ chối %s ← %j: %s', async (role, ref, reason) => {
    const r = createProviderRegistry();
    r.register(writer());
    r.register(reader());
    expect(await r.check(role, ref)).toMatchObject({ ok: false, reason });
    await expect(r.assign(role, ref)).rejects.toThrow(reason);
  });

  it('provider_capability: manifest đổi sau khi đăng ký vẫn bị chặn ở check', async () => {
    const r = createProviderRegistry();
    const p = writer();
    r.register(p);
    (p.manifest as { capabilities: { write: boolean } }).capabilities.write = false;
    expect(await r.check('implementer', { provider: 'alpha', model: 'big' })).toMatchObject({ ok: false, reason: 'provider_capability' });
  });

  it('listModels có cache; lỗi → rỗng và thử lại lần sau', async () => {
    const r = createProviderRegistry();
    const p = writer();
    r.register(p);
    await r.models('alpha');
    await r.findModel('alpha', 'big');
    expect(p.listCalls).toBe(1);
    const broken = stub('delta', {}, new Error('offline'));
    r.register(broken);
    expect(await r.models('delta')).toEqual([]);
    await r.models('delta');
    expect(broken.listCalls).toBe(2);
    expect(await r.models('nobody')).toEqual([]);
  });
});
