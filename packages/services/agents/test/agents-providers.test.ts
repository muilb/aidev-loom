import { afterEach, describe, expect, it } from 'vitest';
import { BUILTIN_SENSITIVE_PATTERNS, DEFAULT_POLICY, type ModelInfo } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { claudeLike, codexLike, kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import { registerSettingsHandlers } from '@aidev/service-settings';
import { createModelLists, registerAgentsHandlers } from '../src/index.ts';
import { scrub } from '../src/providers.ts';

let env: KernelEnv;
// Dựng khoá giả lúc chạy để secret-scan không coi là khoá thật.
const FAKE_KEY = ['sk', 'test', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'].join('-');
const ANT_KEY = ['sk', 'ant', 'api03', 'X'.repeat(32)].join('-');
const prevKey = process.env.OPENAI_API_KEY;

afterEach(() => {
  env?.close();
  env = undefined as never;
  if (prevKey === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = prevKey;
});

function setup(withRegistry = true) {
  const registry = createProviderRegistry();
  const claude = claudeLike();
  const codex = codexLike();
  registry.register(claude);
  registry.register(codex);
  env = kernelEnv(withRegistry ? { providers: registry } : {});
  registerSettingsHandlers(env.router, { systemLocales: ['vi-VN'] });
  registerAgentsHandlers(env.router);
  return { claude, codex };
}

describe('service-agents — providers.status (F12 R5, R8)', () => {
  it('liệt kê provider từ registry: manifest, đăng nhập, model, trần lượt theo settings', async () => {
    const { codex } = setup();
    codex.auth = { state: 'missing', method: 'env-key', detail: 'chưa có OPENAI_API_KEY' };
    await env.call('settings.update', { limits: { providers: { claude: { maxConcurrent: 3 } } } });
    const { items } = await env.call('providers.status', {});
    expect(items.map((i) => [i.manifest.id, i.auth.state, i.models.map((m) => m.alias), i.turns.maxConcurrent])).toEqual([
      ['claude', 'ok', ['opus', 'sonnet'], 3],
      ['codex', 'missing', ['default'], 2],
    ]);
    expect(items[0]).toMatchObject({ sdkVersion: null, modelsError: null, rateLimitedUntil: null, rateLimited24h: 0, turns: { running: 0, waiting: 0 } });
  });

  it('AC-12-06: env có khoá giả → output không chứa giá trị khoá (detail, lỗi listModels, lỗi authStatus)', async () => {
    process.env.OPENAI_API_KEY = FAKE_KEY;
    const { codex, claude } = setup();
    codex.auth = { state: 'invalid', method: 'env-key', detail: `401 với khoá ${FAKE_KEY}` };
    codex.models = new Error(`listModels lỗi: Bearer ${FAKE_KEY}`);
    claude.auth = new Error(`authorization: ${ANT_KEY}`);
    const out = await env.call('providers.status', {});
    const text = JSON.stringify(out);
    expect(text).not.toContain(FAKE_KEY);
    expect(text).not.toContain(ANT_KEY);
    expect(out.items[1]).toMatchObject({ auth: { state: 'invalid' }, models: [] });
    expect(out.items[1]?.modelsError).toContain('[REDACTED]');
    expect(out.items[0]?.auth.state).toBe('unknown');
    expect(scrub(`x ${FAKE_KEY} y`, ['OPENAI_API_KEY'])).not.toContain(FAKE_KEY);
  });

  it('lượt đang chạy từ agent_turns; số lần 429 trong 24 giờ + mốc chờ từ event agent_rate_limited', async () => {
    setup();
    const now = 1_700_000_000_000;
    env.db.prepare("INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('h', '{}', 1)").run();
    env.db.prepare(`INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, created_at, updated_at)
      VALUES ('01JF0000000000000000000001', 1, 'h', 't', '{}', 'running', 1, 1)`).run();
    env.db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state) VALUES ('r1', '01JF0000000000000000000001', 'chat', 1, 1, 'running')").run();
    env.db.prepare("INSERT INTO agent_turns (id, step_run_id, provider, started_at) VALUES ('t1', 'r1', 'claude', 1)").run();
    env.db.prepare("INSERT INTO agent_turns (id, step_run_id, provider, started_at, ended_at) VALUES ('t2', 'r1', 'claude', 1, 2)").run();
    env.services.events.transact((emit) => {
      env.setNow(now - 25 * 3600_000);
      emit({ type: 'agent_rate_limited', actor: 'system', payload: { provider: 'claude', model: 'm', waitMs: 0, retryAt: now - 1 } });
      env.setNow(now - 60_000);
      emit({ type: 'agent_rate_limited', actor: 'system', payload: { provider: 'claude', model: 'm', waitMs: 0, retryAt: now + 5_000 } });
      emit({ type: 'agent_rate_limited', actor: 'system', payload: { provider: 'codex', model: 'm', waitMs: 0, retryAt: now - 10 } });
    });
    env.setNow(now);
    const { items } = await env.call('providers.status', {});
    expect(items[0]).toMatchObject({ turns: { running: 1 }, rateLimited24h: 1, rateLimitedUntil: now + 5_000 });
    expect(items[1]).toMatchObject({ rateLimited24h: 1, rateLimitedUntil: null });
  });

  it('T-16-62: provider có bản nhớ → trả lời ngay dù chưa đọc xong; không để lộ dấu tài khoản', async () => {
    let done: (models: ModelInfo[]) => void = () => {};
    const claude = Object.assign(claudeLike(), { fallbackModels: [], accountMark: () => 'dau-tai-khoan', readModels: () => new Promise<ModelInfo[]>((ok) => (done = ok)) });
    const registry = createProviderRegistry(createModelLists({ now: () => 9 }));
    registry.register(claude);
    env = kernelEnv({ providers: registry });
    registerSettingsHandlers(env.router, { systemLocales: ['vi-VN'] });
    registerAgentsHandlers(env.router);
    const first = await env.call('providers.status', {});
    expect(first.items[0]).toMatchObject({ models: [], modelsPending: true, modelsReadAt: null, modelsError: null });
    done([{ id: 'a', family: 'a', capabilities: { structuredOutput: true, effort: [] }, costTier: 'mid' }]);
    await new Promise((r) => setTimeout(r, 0));
    const next = await env.call('providers.status', {});
    expect(next.items[0]).toMatchObject({ models: [{ id: 'a' }], modelsReadAt: 9 });
    expect(next.items[0]).not.toHaveProperty('modelsPending');
    expect(JSON.stringify([first, next])).not.toContain('dau-tai-khoan');
  });

  it('engine chưa nối registry → danh sách rỗng', async () => {
    setup(false);
    expect(await env.call('providers.status', {})).toEqual({ items: [] });
  });
});

describe('service-agents — isolation.status (F12 R10)', () => {
  it('T-08-21: treeKill đọc lại mỗi lần hỏi; engine-host không biết → bỏ trường', async () => {
    env = kernelEnv({});
    let method: 'job-object' | 'taskkill' | undefined = 'job-object';
    registerAgentsHandlers(env.router, undefined, () => method);
    expect(await env.call('isolation.status', {})).toMatchObject({ treeKill: 'job-object' });
    method = 'taskkill';
    expect(await env.call('isolation.status', {})).toMatchObject({ treeKill: 'taskkill' });
    method = undefined;
    expect(await env.call('isolation.status', {})).not.toHaveProperty('treeKill');
  });

  it('v1: Mức A', async () => {
    setup();
    expect(await env.call('isolation.status', {})).toEqual({ level: 'A', supported: ['A'], sensitive: [...BUILTIN_SENSITIVE_PATTERNS], protectedPaths: [...DEFAULT_POLICY.protected_paths] });
  });
});
