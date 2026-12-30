// Cả luồng của đính kèm theo yêu cầu (F18 R12, R15, R16, R17; AC-18-09, AC-18-12; T-18-06): engine, kho file và bước `agent` thật, provider giả.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AgentRunInput, ModelInfo } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { createFakeProvider, type FakeStep } from '@aidev/provider-fake';
import { afterEach, describe, expect, it } from 'vitest';
import { echoScript, type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 3, 0, 0, 0, 2]);
const step = (id: string, role: string, prompt: string) => `  - id: ${id}\n    uses: agent\n    with: { role: ${role}, profile: read-only, prompt: "${prompt}" }\n`;
const model = (alias: string): ModelInfo => ({ id: `${alias}-x`, alias, family: alias, capabilities: { structuredOutput: true, effort: [] }, costTier: 'mid' });
const QUOTA: FakeStep[] = [{ kind: 'fail', code: 'quota', message: 'hết hạn mức' }];

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

interface Got { provider: string; prompt: string; images: string[] }
function boot(onTurn: (g: Got) => void = () => undefined) {
  const home = tempHome();
  const wfDir = tempHome('attach wf ');
  fs.writeFileSync(path.join(wfDir, 'flow.yaml'), `schema: aidev/workflow@1\nid: flow\ntitle: T\nworkspace: none\ninput:\n  request: required\nsteps:\n${
    step('plan', 'planner', 'plan {{session.request}}') + step('blind', 'planner', 'blind') + step('code', 'implementer', 'code {{ session.request }}') + step('review', 'reviewer', 'review {{session.request}}')}`);
  const got: Got[] = [];
  const record = (provider: string, script: (i: AgentRunInput) => FakeStep[]) => (i: AgentRunInput) => {
    const g = { provider, prompt: i.prompt, images: (i.attachments ?? []).map((a) => a.path) };
    got.push(g);
    onTurn(g);
    return script(i);
  };
  const providers = createProviderRegistry();
  providers.register(createFakeProvider({ id: 'claude', models: [model('opus'), model('sonnet')], script: record('claude', (i) => [...echoScript(i)]) }));
  providers.register(createFakeProvider({ id: 'codex', models: [model('gpt')], script: record('codex', () => QUOTA) }));
  const engine = startEngine({
    aidevHome: home, keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] }, dbFile: ':memory:', providers,
    workflowsDir: wfDir, hiddenWorkflows: [], onError: () => undefined,
  });
  engines.push(engine);
  const send = async <R>(kind: 'query' | 'command', name: string, input: unknown): Promise<R> => {
    const r = (await engine.dispatch({ apiVersion: 1, id: 'c', kind, name, input } as never)) as { ok: boolean; output?: unknown; error?: unknown };
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return r.output as R;
  };
  const roles = () => send('command', 'settings.update', {
    agents: { roles: {
      planner: { chain: [{ provider: 'claude', model: 'opus' }] }, implementer: { chain: [{ provider: 'claude', model: 'opus' }] },
      reviewer: { chain: [{ provider: 'codex', model: 'gpt' }, { provider: 'claude', model: 'sonnet' }], onUnavailable: 'next' },
    } },
  });
  const add = async (name: string, data: Uint8Array) => (await send<{ attachment: { id: string } }>('command', 'attachment.add', { name, data })).attachment.id;
  const create = async (attachments: string[]) => (await send<{ session: { id: string } }>('command', 'session.create', { workflowId: 'flow', request: 'Sửa nút', attachments })).session.id;
  const done = async (sessionId: string) => {
    for (let i = 0; i < 1000; i++) {
      const s = await send<{ state: string; stateReason: string | null }>('query', 'session.get', { sessionId });
      if (['succeeded', 'failed', 'cancelled'].includes(s.state)) return s.state;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error('hết giờ');
  };
  return { engine, home, got, roles, add, create, done };
}

describe('engine-host: đính kèm theo yêu cầu', () => {
  it('AC-18-09, AC-18-12: plan, code, review nhận đủ file chữ và ảnh; bước không đọc yêu cầu không nhận gì; đổi sang hãng dự phòng thì gửi lại đủ', async () => {
    const t = boot();
    await t.roles();
    const id = await t.create([await t.add('loi.txt', new TextEncoder().encode('dòng lỗi 42')), await t.add('a.png', PNG)]);
    expect(await t.done(id)).toBe('succeeded');
    const [plan, blind, code, reviewCodex, reviewClaude] = t.got;
    expect(t.got.map((g) => g.provider)).toEqual(['claude', 'claude', 'claude', 'codex', 'claude']);
    for (const g of [plan, code, reviewCodex, reviewClaude]) {
      expect(g?.prompt).toMatch(/^\w+ Sửa nút\n\n[^\n]+\n<data source="attachment" name="loi\.txt">\ndòng lỗi 42\n<\/data>\n1 ảnh do người dùng đính kèm/);
      expect(g?.images).toHaveLength(1);
      expect(new Uint8Array(fs.readFileSync(g?.images[0] ?? ''))).toEqual(PNG);
      expect(path.dirname(g?.images[0] ?? '')).toBe(path.join(t.home, 'sessions', id, 'inputs'));
    }
    expect(blind).toMatchObject({ prompt: 'blind', images: [] });
    expect(fs.readdirSync(path.join(t.home, 'tmp', 'attachments'))).toEqual([]);
  });

  it('ảnh bị sửa trên đĩa giữa hai bước → bước sau dừng, không lượt nào chạy với ảnh đã đổi', async () => {
    const t = boot((g) => g.images.forEach((file) => fs.writeFileSync(file, 'khác')));
    await t.roles();
    const id = await t.create([await t.add('a.png', PNG)]);
    expect(await t.done(id)).toBe('failed');
    expect(t.got.map((g) => g.prompt.split(' ')[0])).toEqual(['plan', 'blind']);
  });
});
