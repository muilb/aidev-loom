// S9: provider thứ ba (echo) qua cùng bộ contract, rồi đăng ký vào ProviderRegistry của kernel —
// không sửa dòng nào của kernel. Registry từ chối gán vai trò vượt năng lực hai tầng.
import { describe, expect, it } from 'vitest';
import { createProviderRegistry } from '@aidev/kernel';
import { providerContract, runTurn, type ContractHarness } from '../src/index.ts';
import { createEchoProvider, ECHO_MANIFEST } from './third-provider/echo-provider.ts';

const SECRET = ['sk', 'proj', 'E'.repeat(40)].join('-');

const harness: ContractHarness = {
  label: 'echo (provider thứ ba)',
  images: 'none',
  input: (over = {}) => ({ cwd: '.', prompt: 'xin chào bạn', model: 'echo-1', profile: 'none', limits: { maxTurns: 1, timeoutMin: 1 }, ...over }),
  basic: () => ({ provider: createEchoProvider(), expectUsage: { input: 3, output: 3, cacheRead: 0, cacheWrite: 0 }, expectText: /^xin chào bạn$/ }),
  hanging: () => ({ provider: createEchoProvider({ delayMs: 60_000 }) }),
  errors: () => [
    { label: 'auth', provider: createEchoProvider(), code: 'auth', input: { prompt: '!fail HTTP 401 unauthorized' } },
    { label: 'secret', provider: createEchoProvider(), code: 'internal', secret: SECRET, input: { prompt: `!fail leaked ${SECRET}` } },
    { label: 'profile không hỗ trợ', provider: createEchoProvider(), code: 'internal', input: { profile: 'workspace-write' } },
  ],
  sessionNotFound: () => ({
    missing: { provider: createEchoProvider(), input: { resumeSessionId: 'phiên-đã-mất' } },
    others: [
      { label: 'mạng', provider: createEchoProvider(), input: { resumeSessionId: 'echo-session', prompt: '!fail ECONNRESET socket hang up' } },
      { label: 'HTTP 500', provider: createEchoProvider(), input: { resumeSessionId: 'echo-session', prompt: '!fail HTTP 500 internal server error' } },
      { label: 'thông điệp lạ', provider: createEchoProvider(), input: { resumeSessionId: 'echo-session', prompt: '!fail session gì đó không ổn' } },
    ],
  }),
  profile: (p) => Promise.resolve(p === 'workspace-write' ? 'unsupported' : { tools: [], write: false, shell: false, network: false }),
};

describe('S9 — provider thứ ba qua provider-testkit', () => {
  for (const c of providerContract(harness)) it(c.name, c.run, c.timeoutMs);
});

describe('S9 — đăng ký provider thứ ba vào registry (không sửa kernel)', () => {
  it('registry nhận echo; từ chối gán vai trò vượt năng lực', async () => {
    const registry = createProviderRegistry();
    registry.register(createEchoProvider({ env: { ECHO_API_KEY: 'x' } })); // "1 dòng register ở engine-host"
    expect(registry.manifests().map((m) => m.id)).toEqual(['echo']);

    expect((await registry.check('planner', { provider: 'echo', model: 'echo' })).ok).toBe(true);
    expect(await registry.check('implementer', { provider: 'echo', model: 'echo-1' })).toMatchObject({ reason: 'role_not_supported' });
    // Giả sử manifest khai thêm reviewer: model echo-1 không có structuredOutput → vẫn bị từ chối ở tầng model.
    const r2 = createProviderRegistry();
    r2.register({ ...createEchoProvider(), manifest: { ...ECHO_MANIFEST, roles: ['reviewer'] } });
    expect(await r2.check('reviewer', { provider: 'echo', model: 'echo-1' })).toMatchObject({ reason: 'model_capability' });

    const p = registry.get('echo');
    expect(p && (await p.authStatus()).state).toBe('ok');
    const { events } = await runTurn(p ?? createEchoProvider(), harness.input({ prompt: 'một hai' }));
    expect(events.at(-1)).toMatchObject({ type: 'done', finalText: 'một hai' });
  });
});
