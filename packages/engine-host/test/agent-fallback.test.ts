// T-06-57 (AC-06-39, 02 §7.2, F06 R5b): engine thật, provider giả — Settings bật `onUnavailable: next` cho reviewer, agent đầu hết hạn mức
// thì bước chạy tiếp bằng mục kế tiếp dùng được; cài đặt đổi sau khi tạo session không có tác dụng (INV-04).
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AgentRunInput, ModelInfo } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { createFakeProvider, type FakeStep } from '@aidev/provider-fake';
import { afterEach, describe, expect, it } from 'vitest';
import { echoScript, type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const step = (id: string, role: string) => `  - id: ${id}\n    uses: agent\n    with: { role: ${role}, profile: read-only, prompt: "${id}" }\n`;
const workflow = (id: string, ...steps: string[]) => `schema: aidev/workflow@1\nid: ${id}\ntitle: T\nworkspace: none\ninput:\n  request: required\nsteps:\n${steps.join('')}`;
const model = (alias: string): ModelInfo => ({ id: `${alias}-x`, alias, family: alias, capabilities: { structuredOutput: true, effort: [] }, costTier: 'mid' });
const QUOTA: FakeStep[] = [{ kind: 'fail', code: 'quota', message: 'hết hạn mức' }];

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

function boot() {
  const wfDir = tempHome('fallback wf ');
  fs.writeFileSync(path.join(wfDir, 'pair.yaml'), workflow('pair', step('code', 'implementer'), step('review', 'reviewer'), step('again', 'reviewer')));
  const providers = createProviderRegistry();
  // `codex` luôn hết hạn mức; bước `code` giữ lượt đủ lâu để đổi cài đặt giữa chừng.
  providers.register(createFakeProvider({ id: 'claude', models: [model('opus'), model('sonnet')], script: (i: AgentRunInput) => [...(i.prompt.includes('code') ? [{ kind: 'delay', ms: 300 } as const] : []), ...echoScript(i)] }));
  providers.register(createFakeProvider({ id: 'codex', models: [model('gpt')], script: () => QUOTA }));
  const errors: unknown[] = [];
  const engine = startEngine({
    aidevHome: tempHome(), keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] }, dbFile: ':memory:', providers,
    workflowsDir: wfDir, hiddenWorkflows: [], onError: (e) => errors.push(e),
  });
  engines.push(engine);
  let seq = 0;
  const call = async <R>(kind: 'query' | 'command', name: string, input: unknown): Promise<R> => {
    const r = (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as { ok: boolean; output?: unknown; error?: unknown };
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return r.output as R;
  };
  const reviewer = (onUnavailable: 'fail' | 'next') => call('command', 'settings.update', {
    agents: { roles: { implementer: { chain: [{ provider: 'claude', model: 'opus' }] }, reviewer: { chain: [{ provider: 'codex', model: 'gpt' }, { provider: 'claude', model: 'opus' }, { provider: 'claude', model: 'sonnet' }], onUnavailable } } },
  });
  const create = async () => (await call<{ session: { id: string } }>('command', 'session.create', { workflowId: 'pair', request: 'x' })).session.id;
  const done = async (sessionId: string) => {
    for (let i = 0; i < 1000; i++) {
      const s = await call<{ state: string; stateReason: string | null }>('query', 'session.get', { sessionId });
      if (['succeeded', 'failed', 'cancelled'].includes(s.state)) return s;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error('hết giờ');
  };
  const { db } = engine.services;
  return {
    errors, reviewer, create, done,
    turns: (id: string) => db.prepare('SELECT r.step_id AS s, t.model AS m FROM agent_turns t JOIN step_runs r ON r.id = t.step_run_id WHERE r.session_id = ? ORDER BY t.rowid').all<{ s: string; m: string }>(id).map((t) => `${t.s}:${t.m}`),
    fallbacks: (id: string) => db.prepare("SELECT payload_json AS p FROM events WHERE type = 'agent_fallback' AND session_id = ? ORDER BY id").all<{ p: string }>(id).map((r) => JSON.parse(r.p) as object),
  };
}

describe('engine-host — dự phòng lúc chạy (T-06-57)', () => {
  it('AC-06-39: Codex hết hạn mức → reviewer sang Claude, bỏ model trùng implementer; bước sau dùng luôn agent mới; đổi cài đặt giữa chừng không ảnh hưởng', async () => {
    const t = boot();
    await t.reviewer('next');
    const id = await t.create();
    await t.reviewer('fail');
    expect(await t.done(id)).toMatchObject({ state: 'succeeded' });
    expect(t.turns(id)).toEqual(['code:opus-x', 'review:gpt-x', 'review:sonnet-x', 'again:sonnet-x']);
    expect(t.fallbacks(id)).toEqual([{ role: 'reviewer', from: { provider: 'codex', model: 'gpt-x' }, to: { provider: 'claude', model: 'sonnet-x' }, reason: 'quota' }]);
    expect(t.errors).toEqual([]);
  });

  it('02 §7.2: mặc định fail → bước dừng, session failed agent_quota, không có event; bật next sau khi tạo cũng không chuyển', async () => {
    const t = boot();
    await t.reviewer('fail');
    const id = await t.create();
    await t.reviewer('next');
    expect(await t.done(id)).toMatchObject({ state: 'failed', stateReason: 'agent_quota' });
    expect([t.turns(id), t.fallbacks(id)]).toEqual([['code:opus-x', 'review:gpt-x'], []]);
  });
});
