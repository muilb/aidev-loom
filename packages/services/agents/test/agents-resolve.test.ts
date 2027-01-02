import { afterEach, describe, expect, it } from 'vitest';
import { createProviderRegistry } from '@aidev/kernel';
import { claudeLike, codexLike, kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import { defaultSettings, registerSettingsHandlers } from '@aidev/service-settings';
import { registerAgentsHandlers } from '../src/index.ts';
import { DEFAULT_ROLE_ASSIGNMENTS, type ImplementerAgent, resolveAgent, resolveAllRoles } from '../src/resolve.ts';
import { testModel } from '../src/test-model.ts';

let env: KernelEnv;
afterEach(() => {
  env?.close();
  env = undefined as never;
});

function registry(opts: { codex?: boolean } = {}) {
  const r = createProviderRegistry();
  const claude = claudeLike();
  const codex = codexLike();
  r.register(claude);
  if (opts.codex !== false) r.register(codex);
  return { r, claude, codex };
}

function setup(opts: { codex?: boolean; withRegistry?: boolean } = {}) {
  const reg = registry(opts);
  env = kernelEnv(opts.withRegistry === false ? {} : { providers: reg.r });
  registerSettingsHandlers(env.router, { systemLocales: ['vi-VN'] });
  registerAgentsHandlers(env.router);
  return reg;
}

describe('service-agents — resolveAgent (02 §7.2, 01 §3.3)', () => {
  it('ví dụ 01 §3.3: máy chỉ có Claude → implementer opus; reviewer bỏ codex (chưa có), bỏ opus (trùng model), chọn sonnet', async () => {
    const { r } = registry({ codex: false });
    const roles = await resolveAllRoles({ registry: r, settings: defaultSettings(['vi-VN']) });
    const by = Object.fromEntries(roles.map((x) => [x.role, x]));
    expect(by.implementer).toMatchObject({ selected: { provider: 'claude', model: 'claude-opus-x' }, skipped: [], remaining: [{ provider: 'claude', model: 'sonnet' }] });
    expect(by.reviewer?.selected).toEqual({ provider: 'claude', model: 'claude-sonnet-x' });
    expect(by.reviewer?.skipped.map((s) => [s.ref.provider, s.ref.model, s.reason])).toEqual([
      ['codex', 'default', 'unknown_provider'],
      ['claude', 'opus', 'diversity'],
    ]);
    expect(by.assistant?.selected).toEqual({ provider: 'claude', model: 'claude-sonnet-x' });
    expect(roles.map((x) => x.role)).toEqual(['implementer', 'reviewer', 'planner', 'assistant']);
  });

  it('AC-12-10: implementer không bao giờ chọn codex (write: false) — chuỗi chỉ có codex → không chọn được', async () => {
    const { r } = registry();
    const s = defaultSettings(['vi-VN']);
    const res = await resolveAgent('implementer', { registry: r, settings: s, chain: [{ provider: 'codex', model: 'default' }] });
    expect(res.resolution.selected).toBeNull();
    expect(res.resolution.skipped).toEqual([expect.objectContaining({ ref: { provider: 'codex', model: 'default' }, reason: 'role_not_supported' })]);
  });

  it('chưa đăng nhập → not_logged_in; readScope worktree + provider không ép phạm vi → read_scope; unrestricted → được', async () => {
    const { r, claude } = registry();
    let s = defaultSettings(['vi-VN']);
    const rev = await resolveAgent('reviewer', { registry: r, settings: s });
    expect(rev.resolution.skipped[0]).toMatchObject({ ref: { provider: 'codex' }, reason: 'read_scope' });
    s = { ...s, security: { readScope: 'unrestricted', guards: [] } };
    expect((await resolveAgent('reviewer', { registry: r, settings: s })).resolution.selected).toEqual({ provider: 'codex', model: 'gpt-x' });
    claude.auth = { state: 'missing' };
    const impl = await resolveAgent('implementer', { registry: r, settings: s });
    expect(impl.resolution.selected).toBeNull();
    expect(impl.resolution.skipped.map((x) => x.reason)).toEqual(['not_logged_in', 'not_logged_in']);
  });

  it('AC-10-63: session bắt đầu từ PR bỏ qua provider chưa khai dùng được, kể cả khi chưa đăng nhập; chỉ có provider đó → không chọn được; session thường không đổi', async () => {
    const { r, codex } = registry();
    const base = defaultSettings(['vi-VN']);
    const settings = { ...base, security: { ...base.security, readScope: 'unrestricted' as const } };
    const gpt = { provider: 'codex', model: 'default' };
    const pick = async (chain: { provider: string; model: string }[], fromPr?: boolean) => {
      const { resolution: x } = await resolveAgent('reviewer', { registry: r, settings, chain, ...(fromPr === undefined ? {} : { fromPr }) });
      return [x.selected?.provider ?? null, x.skipped.map((s) => [s.ref.provider, s.reason])];
    };
    const both = [gpt, { provider: 'claude', model: 'opus' }];
    expect(await pick(both, true)).toEqual(['claude', [['codex', 'pr_source']]]);
    expect(await pick([gpt], true)).toEqual([null, [['codex', 'pr_source']]]);
    expect([await pick(both), await pick(both, false)]).toEqual([['codex', []], ['codex', []]]);
    codex.authStatus = () => Promise.resolve({ state: 'missing' });
    expect(await pick([gpt], true)).toEqual([null, [['codex', 'pr_source']]]);
  });

  it('model không có / effort không hỗ trợ / diversity provider; authStatus ném → coi như không rõ (không chặn)', async () => {
    const { r, claude } = registry();
    const s = { ...defaultSettings(['vi-VN']), security: { readScope: 'unrestricted' as const, guards: [] } };
    claude.auth = new Error('mạng');
    const res = await resolveAgent('planner', {
      registry: r, settings: s, chain: [{ provider: 'claude', model: 'haiku' }, { provider: 'claude', model: 'opus', effort: 'high' }],
    });
    expect(res.resolution.skipped).toEqual([expect.objectContaining({ reason: 'model_not_found' })]);
    expect(res.agent).toMatchObject({ provider: 'claude', model: 'claude-opus-x', effort: 'high' });
    const div = await resolveAgent('reviewer', {
      registry: r, settings: { ...s, agents: { roles: { reviewer: { chain: [{ provider: 'claude', model: 'opus' }, { provider: 'codex', model: 'default' }], diversity: 'provider' } } } },
      implementers: [{ provider: 'claude', model: 'claude-sonnet-x', family: 'claude-sonnet' }],
    });
    expect(div.resolution.skipped[0]).toMatchObject({ reason: 'diversity' });
    expect(div.resolution.selected).toEqual({ provider: 'codex', model: 'gpt-x' });
  });

  it('F07 R5, 02 §7.2 (T-07-05): reviewer sau khác model với reviewer trước ở mọi mức; diversity ghi trong bước thay mức của vai trò', async () => {
    const { r } = registry();
    const s = { ...defaultSettings(['vi-VN']), security: { readScope: 'unrestricted' as const, guards: [] } };
    const opus = { provider: 'claude', model: 'claude-opus-x', family: 'claude-opus' };
    const chain = [{ provider: 'claude', model: 'opus' }, { provider: 'claude', model: 'sonnet' }, { provider: 'codex', model: 'default' }];
    const pick = async (o: object) => (await resolveAgent('reviewer', { registry: r, settings: s, chain, ...o })).agent?.model;
    expect(await pick({ implementers: [opus] })).toBe('claude-sonnet-x');
    expect(await pick({ implementers: [opus], peers: [{ provider: 'claude', model: 'claude-sonnet-x', family: 'claude-sonnet' }] })).toBe('gpt-x');
    expect(await pick({ implementers: [opus], diversity: 'provider' })).toBe('gpt-x');
    expect(await pick({ implementers: [opus], diversity: 'none' })).toBe('claude-opus-x');
    expect(await pick({ diversity: 'none', peers: [opus] })).toBe('claude-sonnet-x');
  });

  it('F07 R5 (T-07-05): máy chỉ có Claude, implementer opus → đủ ba reviewer khi có đủ model, cùng family với nhau cũng được; hết model → lý do từng mục', async () => {
    const { r, claude } = registry({ codex: false });
    const [opus, sonnet] = await claude.listModels();
    const model = (id: string, family: string) => ({ ...sonnet, id, family, alias: id }) as typeof sonnet & object;
    claude.listModels = () => Promise.resolve([opus as never, model('sonnet-1', 'sonnet'), model('sonnet-2', 'sonnet'), model('haiku-1', 'haiku')]);
    const chain = ['claude-opus-x', 'sonnet-1', 'sonnet-2', 'haiku-1'].map((m) => ({ provider: 'claude', model: m }));
    const ctx = { registry: r, settings: defaultSettings(['vi-VN']), chain, implementers: [{ provider: 'claude', model: 'claude-opus-x', family: (opus as { family: string }).family }] };
    const peers: ImplementerAgent[] = [];
    for (let i = 0; i < 3; i++) peers.push((await resolveAgent('reviewer', { ...ctx, peers })).agent as ImplementerAgent);
    expect(peers.map((p) => p.model)).toEqual(['sonnet-1', 'sonnet-2', 'haiku-1']);
    const none = await resolveAgent('reviewer', { ...ctx, peers });
    expect(none.agent).toBeNull();
    expect(none.resolution.skipped.map((s) => [s.ref.model, s.reason, s.detail])).toEqual([
      ['claude-opus-x', 'diversity', 'cùng model với claude/claude-opus-x'],
      ...['sonnet-1', 'sonnet-2', 'haiku-1'].map((m) => [m, 'diversity', `claude/${m} đã dùng cho reviewer khác trong cùng bước`]),
    ]);
  });

  it('chuỗi từ Settings thay hẳn chuỗi built-in; chuỗi mặc định theo bảng 01 §3.3', async () => {
    const { r } = registry();
    const s = { ...defaultSettings(['vi-VN']), agents: { roles: { assistant: { chain: [{ provider: 'claude', model: 'opus' }] } } } };
    expect((await resolveAgent('assistant', { registry: r, settings: s })).resolution).toMatchObject({
      selected: { provider: 'claude', model: 'claude-opus-x' }, remaining: [],
    });
    expect(DEFAULT_ROLE_ASSIGNMENTS.assistant.chain.map((c) => `${c.provider}/${c.model}`)).toEqual(['claude/sonnet', 'claude/opus', 'codex/default']);
  });
});

describe('service-agents — agents.resolve', () => {
  it('AC-12-08: agents.resolve = kết quả resolveAgent cùng đầu vào (hàm dùng chung với session.create)', async () => {
    const { r } = setup();
    await env.call('settings.update', { agents: { roles: { reviewer: { chain: [{ provider: 'claude', model: 'sonnet' }] } } } });
    const out = await env.call('agents.resolve', {});
    const settings = await env.call('settings.get', {});
    expect(out.roles).toEqual(await resolveAllRoles({ registry: r, settings }));
    expect(out.roles.find((x) => x.role === 'reviewer')?.selected).toEqual({ provider: 'claude', model: 'claude-sonnet-x' });
  });

  it('projectId lạ → not_found; engine chưa nối registry → unsupported not_configured', async () => {
    setup();
    expect((await env.callError('agents.resolve', { projectId: '01JF0000000000000000000000' })).code).toBe('not_found');
    env.db.prepare("INSERT INTO projects (id, name, path, created_at) VALUES ('01JF0000000000000000000001', 'p', 'D:/p', 1)").run();
    expect((await env.call('agents.resolve', { projectId: '01JF0000000000000000000001' })).roles).toHaveLength(4);
    env.close();
    setup({ withRegistry: false });
    expect(await env.callError('agents.resolve', {})).toMatchObject({ code: 'unsupported', reason: 'not_configured' });
  });
});

describe('service-agents — Codex trong chuỗi reviewer mặc định (T-12-21)', () => {
  const OPUS = { provider: 'claude', model: 'opus' };
  const SONNET = { provider: 'claude', model: 'sonnet' };
  const CODEX = { provider: 'codex', model: 'default' };
  const role = async (id: string) => (await env.call('agents.resolve', {})).roles.find((x) => x.role === id);

  it('AC-12-18 (engine): Codex chưa đăng nhập → providers.status báo missing, reviewer là model Claude kế tiếp khác implementer, có lý do từng mục', async () => {
    const { codex } = setup();
    codex.auth = { state: 'missing' };
    const status = (await env.call('providers.status', {})).items.find((i) => i.manifest.id === 'codex');
    expect(status).toMatchObject({ auth: { state: 'missing' }, manifest: { auth: { loginCommand: 'codex login' } } });
    const expected = {
      selected: { provider: 'claude', model: 'claude-sonnet-x' },
      skipped: [
        { ref: CODEX, reason: 'not_logged_in', detail: 'codex chưa đăng nhập, chạy: codex login' },
        { ref: OPUS, reason: 'diversity', detail: 'cùng model với claude/claude-opus-x' },
      ],
      remaining: [],
    };
    // Phạm vi đọc mặc định (worktree) cũng chặn Codex, nhưng lý do báo trước là chưa đăng nhập.
    expect(await role('reviewer')).toMatchObject(expected);
    await env.call('settings.update', { security: { readScope: 'unrestricted' } });
    expect(await role('implementer')).toMatchObject({ selected: { provider: 'claude', model: 'claude-opus-x' } });
    expect(await role('reviewer')).toMatchObject(expected);
    // Đăng nhập xong: lần resolve kế tiếp dùng Codex ngay; đăng xuất thì bỏ ngay.
    codex.auth = { state: 'ok', method: 'cli-login' };
    expect(await role('reviewer')).toMatchObject({ selected: { provider: 'codex', model: 'gpt-x' }, skipped: [], remaining: [OPUS, SONNET] });
    codex.auth = { state: 'missing' };
    expect(await role('reviewer')).toMatchObject(expected);
  });

  it('AC-12-18 (engine): implementer là sonnet → reviewer là opus; implementer không có model dùng được → không có gì để so', async () => {
    const { codex } = setup();
    codex.auth = { state: 'missing' };
    await env.call('settings.update', { agents: { roles: { implementer: { chain: [SONNET] } } } });
    expect(await role('reviewer')).toMatchObject({ selected: { provider: 'claude', model: 'claude-opus-x' }, skipped: [{ reason: 'not_logged_in' }], remaining: [SONNET] });
    await env.call('settings.update', { agents: { roles: { implementer: { chain: [{ provider: 'claude', model: 'khong-co' }] } } } });
    expect(await role('reviewer')).toMatchObject({ selected: { provider: 'claude', model: 'claude-opus-x' } });
  });

  it('đăng nhập hết hiệu lực → bỏ qua, nói rõ khác với chưa đăng nhập, không lộ detail của provider; chưa biết / lỗi khi hỏi → không chặn', async () => {
    const { codex } = setup();
    await env.call('settings.update', { security: { readScope: 'unrestricted' } });
    codex.auth = { state: 'invalid', method: 'env-key', detail: '401 với khoá bi-mat' };
    const r = await role('reviewer');
    expect(r).toMatchObject({ selected: { model: 'claude-sonnet-x' }, skipped: [{ reason: 'not_logged_in', detail: 'codex đăng nhập không còn hợp lệ, chạy: codex login' }, { reason: 'diversity' }] });
    expect(JSON.stringify(r)).not.toContain('bi-mat');
    for (const auth of [{ state: 'unknown' as const }, new Error('mạng')]) {
      codex.auth = auth;
      expect((await role('reviewer'))?.selected).toEqual({ provider: 'codex', model: 'gpt-x' });
      expect((await env.call('providers.status', {})).items.find((i) => i.manifest.id === 'codex')?.auth.state).toBe('unknown');
    }
  });

  it('chỉ còn model trùng implementer → không chọn, đủ lý do từng mục; `diversity: none` → chọn được; provider không có lệnh đăng nhập → chỉ nêu trạng thái', async () => {
    const { codex } = setup();
    codex.auth = { state: 'missing' };
    delete codex.manifest.auth.loginCommand;
    await env.call('settings.update', { agents: { roles: { reviewer: { chain: [CODEX, OPUS] } } } });
    expect(await role('reviewer')).toMatchObject({
      selected: null, remaining: [], skipped: [{ ref: CODEX, reason: 'not_logged_in', detail: 'codex chưa đăng nhập' }, { ref: OPUS, reason: 'diversity' }],
    });
    await env.call('settings.update', { agents: { roles: { reviewer: { chain: [CODEX, OPUS], diversity: 'none' } } } });
    expect(await role('reviewer')).toMatchObject({ selected: { provider: 'claude', model: 'claude-opus-x' }, skipped: [{ reason: 'not_logged_in' }] });
  });
});

describe('service-agents — agent.testModel (AC-12-33 phía engine)', () => {
  it('gọi thử một lượt: không tool, không lưu phiên, đổi alias → id thật; trả usage', async () => {
    const { claude } = setup();
    claude.script = [
      { type: 'usage', scope: 'call', input: 12, output: 2, cacheRead: 0, cacheWrite: 0 },
      { type: 'done', sdkSessionId: 's', finalText: 'OK' },
    ];
    const out = await env.call('agent.testModel', { provider: 'claude', model: 'opus' });
    expect(out).toEqual({ ok: true, model: 'claude-opus-x', latencyMs: 0, error: null, usage: { input: 12, output: 2 } });
    expect(claude.runs).toHaveLength(1);
    expect(claude.runs[0]).toMatchObject({ model: 'claude-opus-x', profile: 'none', persistSession: false, limits: { maxTurns: 1 } });
  });

  it('F06 R17: thử xong thì xoá đúng file phiên của lượt thử; xoá lỗi không làm hỏng kết quả; lượt không mở phiên thì không xoá gì', async () => {
    const { claude } = setup();
    const deleted: (readonly string[])[] = [];
    const errors: unknown[] = [];
    const run = () => testModel(env.services as never, { provider: 'claude', model: 'opus' }, 1000, (e) => errors.push(e));
    let bytes = 9;
    claude.sessionFilesSize = () => Promise.resolve({ bytes });
    claude.deleteSessionFiles = (ids) => (deleted.push(ids), Promise.resolve({ deleted: 1 }));
    claude.script = [{ type: 'done', sdkSessionId: 'phien-thu', finalText: 'OK' }];
    expect(await run()).toMatchObject({ ok: true });
    await expect.poll(() => deleted).toEqual([['phien-thu']]);
    expect(errors).toEqual([]);

    // Như Codex: xoá hỏng thì đếm 0 chứ không ném lỗi.
    claude.deleteSessionFiles = () => Promise.resolve({ deleted: 0 });
    expect(await run()).toMatchObject({ ok: true });
    await expect.poll(() => errors.map(String)).toEqual([expect.stringContaining('không xoá được file phiên')]);

    // Provider không lưu phiên nên không có file: không gọi xoá, không ghi nhật ký.
    bytes = 0;
    claude.deleteSessionFiles = (ids) => (deleted.push(ids), Promise.resolve({ deleted: 0 }));
    expect(await run()).toMatchObject({ ok: true });
    await new Promise((r) => setTimeout(r, 20));
    expect([deleted.length, errors.length]).toEqual([1, 1]);

    bytes = 9;
    claude.script = [{ type: 'error', code: 'model_unavailable', message: 'x', retryable: false }];
    expect(await run()).toMatchObject({ ok: false });
    await new Promise((r) => setTimeout(r, 20));
    expect(deleted).toHaveLength(1);
  });

  it('F06 R17, AC-06-27: lượt thử đã mở phiên rồi lỗi, ném hay quá giờ → vẫn xoá đúng file phiên đó', async () => {
    const { claude } = setup();
    const deleted: string[] = [];
    claude.sessionFilesSize = () => Promise.resolve({ bytes: 9 });
    claude.deleteSessionFiles = (ids) => (deleted.push(...ids), Promise.resolve({ deleted: 1 }));
    const run = async () => (await testModel(env.services as never, { provider: 'claude', model: 'opus' }, 10)).error?.code;
    claude.script = [{ type: 'provider_session', sdkSessionId: 'phien-loi' }, { type: 'error', code: 'model_unavailable', message: 'x', retryable: false }];
    expect(await run()).toBe('model_unavailable');
    claude.run = async function* () {
      yield { type: 'provider_session', sdkSessionId: 'phien-nem' };
      throw new Error('boom');
    };
    expect(await run()).toBe('internal');
    claude.run = async function* (input) {
      yield { type: 'provider_session', sdkSessionId: 'phien-qua-gio' };
      await new Promise<void>((_, rej) => input.signal.addEventListener('abort', () => rej(new Error('aborted'))));
    };
    expect(await run()).toBe('timeout');
    await expect.poll(() => deleted).toEqual(['phien-loi', 'phien-nem', 'phien-qua-gio']);
  });

  it('AC-06-18, 02 §7.3: thử model theo phạm vi đọc cấp app — worktree → không gọi provider không ép được phạm vi, nêu lý do; unrestricted → gọi', async () => {
    const { codex } = setup();
    codex.script = [{ type: 'done', sdkSessionId: 's', finalText: 'OK' }];
    const test = () => env.call('agent.testModel', { provider: 'codex', model: 'default' });
    expect(await test()).toMatchObject({ ok: false, error: { code: 'model_unavailable', message: expect.stringContaining('không ép được phạm vi đọc') } });
    expect(codex.runs).toEqual([]);
    await env.call('settings.update', { security: { readScope: 'unrestricted' } });
    expect(await test()).toMatchObject({ ok: true, model: 'gpt-x' });
  });

  it('lỗi provider / model nhập tay / không có provider / không done / ném / quá giờ', async () => {
    const { claude } = setup();
    claude.script = [{ type: 'error', code: 'model_unavailable', message: 'no model x-1', retryable: false }];
    expect(await env.call('agent.testModel', { provider: 'claude', model: 'x-1' })).toMatchObject({
      ok: false, model: 'x-1', error: { code: 'model_unavailable' },
    });
    expect(await env.call('agent.testModel', { provider: 'gemini', model: 'g' })).toMatchObject({ ok: false, model: null, error: { code: 'model_unavailable' } });
    claude.script = [];
    expect((await env.call('agent.testModel', { provider: 'claude', model: 'opus' })).error?.code).toBe('internal');
    // eslint-disable-next-line require-yield
    claude.run = async function* () {
      throw new Error('boom');
    };
    expect((await env.call('agent.testModel', { provider: 'claude', model: 'opus' })).error?.code).toBe('internal');
    claude.run = (input) => ({
      // eslint-disable-next-line require-yield
      async *[Symbol.asyncIterator]() {
        await new Promise<void>((_, rej) => input.signal.addEventListener('abort', () => rej(new Error('aborted'))));
      },
    });
    expect((await testModel(env.services as never, { provider: 'claude', model: 'opus' }, 10)).error?.code).toBe('timeout');
  });
});
