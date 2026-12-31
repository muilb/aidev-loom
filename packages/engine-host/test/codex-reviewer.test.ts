// T-12-21 (AC-12-18, 02 §7.2): engine thật + provider-codex thật (không gọi SDK) — chưa đăng nhập thì `agents.resolve`, Xem trước và
// `session.create` cùng bỏ Codex và chọn model Claude kế tiếp; có file đăng nhập thì lần kế tiếp dùng Codex ngay, không mở lại app.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AgentResolution, ModelInfo } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { createCodexProvider } from '@aidev/provider-codex';
import { createFakeProvider } from '@aidev/provider-fake';
import { afterEach, describe, expect, it } from 'vitest';
import { echoScript, type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const step = (id: string, role: string) => `  - id: ${id}\n    uses: agent\n    with: { role: ${role}, profile: read-only, prompt: "x" }\n`;
const workflow = (id: string, ...steps: string[]) => `schema: aidev/workflow@1\nid: ${id}\ntitle: T\nworkspace: none\ninput:\n  request: required\nsteps:\n${steps.join('')}`;
const model = (alias: string): ModelInfo => ({ id: `claude-${alias}-x`, alias, family: `claude-${alias}`, capabilities: { structuredOutput: true, effort: [] }, costTier: 'mid' });

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

function boot() {
  const homeDir = tempHome('codex home ');
  const wfDir = tempHome('codex wf ');
  // Reviewer đứng trước implementer: thứ tự resolve theo vai trò, không theo thứ tự bước (02 §7.2).
  fs.writeFileSync(path.join(wfDir, 'pair.yaml'), workflow('pair', step('review', 'reviewer'), step('code', 'implementer')));
  fs.writeFileSync(path.join(wfDir, 'two.yaml'), workflow('two', step('review', 'reviewer'), step('code', 'implementer'), step('test', 'tester')));
  fs.writeFileSync(path.join(wfDir, 'solo.yaml'), workflow('solo', step('review', 'reviewer')));
  fs.writeFileSync(path.join(wfDir, 'soat.yaml'), workflow('soat', step('code', 'implementer'), '  - { id: soat, uses: review }\n').replace('workspace: none', 'workspace: worktree'));
  const providers = createProviderRegistry();
  providers.register(createFakeProvider({ id: 'claude', models: [model('opus'), model('sonnet'), model('haiku')], script: echoScript }));
  providers.register(createCodexProvider({
    env: {}, homeDir, catalog: () => Promise.resolve([{ slug: 'gpt-6-luna', priority: 7 }, { slug: 'gpt-6.2-sol', priority: 1 }]),
    codex: () => { throw new Error('test không chạy lượt Codex'); },
  }));
  const errors: unknown[] = [];
  const engine = startEngine({
    aidevHome: tempHome(), keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] }, dbFile: ':memory:', providers,
    workflowsDir: wfDir, hiddenWorkflows: [], onError: (e) => errors.push(e),
  });
  engines.push(engine);
  let seq = 0;
  const raw = async (kind: 'query' | 'command', name: string, input: unknown) => (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as { ok: boolean; output?: unknown; error?: unknown };
  const call = async <R>(kind: 'query' | 'command', name: string, input: unknown): Promise<R> => {
    const r = await raw(kind, name, input);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return r.output as R;
  };
  const pick = (roles: AgentResolution[]) => roles.find((r) => r.role === 'reviewer');
  return {
    errors, raw, call,
    login: () => {
      fs.mkdirSync(path.join(homeDir, '.codex'));
      fs.writeFileSync(path.join(homeDir, '.codex', 'auth.json'), '{}');
    },
    auth: async () => (await call<{ items: { manifest: { id: string }; auth: object }[] }>('query', 'providers.status', {})).items.find((i) => i.manifest.id === 'codex')?.auth,
    resolve: async () => pick((await call<{ roles: AgentResolution[] }>('query', 'agents.resolve', {})).roles),
    preview: async (id: string) => pick((await call<{ agents: AgentResolution[] }>('query', 'workflow.preview', { id })).agents),
    sessions: () => engine.services.db.prepare('SELECT COUNT(*) AS n FROM sessions').get<{ n: number }>()?.n,
    /** Kết quả Xem trước của reviewer ở dạng snapshot (`SessionDetail` không có `detail`). */
    inSnapshot: async (id: string) => {
      const r = pick((await call<{ agents: AgentResolution[] }>('query', 'workflow.preview', { id })).agents);
      return { ok: true, ref: r?.selected, skipped: r?.skipped.map(({ ref, reason }) => ({ ref, reason })), rest: r?.remaining };
    },
    /** Agent của reviewer trong snapshot của session vừa tạo. */
    created: async (workflowId: string) => {
      const { session } = await call<{ session: { id: string } }>('command', 'session.create', { workflowId, request: 'x' });
      const row = engine.services.db.prepare('SELECT w.agents_json AS a FROM sessions s JOIN workflow_snapshots w ON w.hash = s.workflow_snapshot WHERE s.id = ?').get<{ a: string }>(session.id);
      return (JSON.parse(row?.a ?? '{}') as Record<string, object>)['reviewer'];
    },
  };
}

describe('engine-host — Codex trong chuỗi reviewer (T-12-21)', () => {
  it('AC-12-18 (engine): chưa đăng nhập → agents.resolve, Xem trước, session.create cùng bỏ Codex; đăng nhập xong → lần kế tiếp dùng Codex', async () => {
    const t = boot();
    // Mở phạm vi đọc để chỉ còn việc đăng nhập quyết định Codex dùng được hay không (Codex không ép được phạm vi).
    await t.call('command', 'settings.update', { security: { readScope: 'unrestricted' } });
    expect(await t.auth()).toEqual({ state: 'missing' });
    const CODEX = { provider: 'codex', model: 'default' };
    const loggedOut = { ref: CODEX, reason: 'not_logged_in', detail: 'codex chưa đăng nhập, chạy: codex login' };
    const before = await t.resolve();
    expect(before).toMatchObject({ selected: { provider: 'claude', model: 'claude-sonnet-x' }, skipped: [loggedOut, { reason: 'diversity' }] });
    expect(await t.preview('pair')).toEqual(before);
    // Snapshot của session giống Xem trước, dù reviewer đứng trước implementer trong workflow.
    expect(await t.created('pair')).toEqual(await t.inSnapshot('pair'));
    expect(await t.created('pair')).toMatchObject({ ref: { provider: 'claude', model: 'claude-sonnet-x' }, skipped: [{ ref: CODEX, reason: 'not_logged_in' }, { reason: 'diversity' }] });
    // Workflow không có implementer: không có gì để so, Xem trước và session cùng chọn opus.
    expect(await t.preview('solo')).toMatchObject({ selected: { provider: 'claude', model: 'claude-opus-x' }, skipped: [loggedOut] });
    expect(await t.created('solo')).toMatchObject({ ref: { provider: 'claude', model: 'claude-opus-x' }, skipped: [{ ref: CODEX, reason: 'not_logged_in' }] });
    expect(t.errors).toEqual([]);

    t.login();
    expect(await t.auth()).toEqual({ state: 'ok', method: 'cli-login' });
    // `default` ra model Codex xếp đầu trong catalog.
    const chosen = { provider: 'codex', model: 'gpt-6.2-sol' };
    const after = await t.resolve();
    expect(after).toMatchObject({ selected: chosen, skipped: [] });
    expect(await t.preview('pair')).toEqual(after);
    expect(await t.created('pair')).toEqual(await t.inSnapshot('pair'));
    expect(await t.created('solo')).toMatchObject({ ref: chosen, skipped: [] });
  });

  it('AC-07-10: bước `review`, chuỗi codex → opus → sonnet, chưa đăng nhập Codex → Xem trước chọn sonnet, ghi lý do của từng mục bị bỏ', async () => {
    const t = boot();
    await t.call('command', 'settings.update', { ...chains({ chain: [{ provider: 'codex', model: 'default' }, claude('opus'), claude('sonnet')], diversity: 'model' }), security: { readScope: 'unrestricted' } });
    const { agents } = await t.call<{ agents: AgentResolution[] }>('query', 'workflow.preview', { id: 'soat' });
    expect(agents.find((a) => a.reviewer === 'soat#1')).toMatchObject({
      selected: claude('claude-sonnet-x'),
      skipped: [{ ref: { provider: 'codex', model: 'default' }, reason: 'not_logged_in' }, { ref: claude('opus'), reason: 'diversity' }],
    });
  });

  const claude = (alias: string) => ({ provider: 'claude', model: alias });
  const chains = (reviewer: object, implementer: object = { chain: [claude('opus')] }) => ({ agents: { roles: { reviewer, implementer } } });

  it('AC-12-18 (engine), 02 §7.2: hai vai trò base implementer (một tuỳ chỉnh) → reviewer khác cả hai; session giống Xem trước', async () => {
    const t = boot();
    await t.call('command', 'role.save', { id: 'tester', base: 'implementer', label: 'T', chain: [claude('sonnet')] });
    await t.call('command', 'settings.update', chains({ chain: [claude('opus'), claude('sonnet'), claude('haiku')] }));
    expect(await t.created('two')).toMatchObject({ ref: claude('claude-haiku-x'), skipped: [{ ref: claude('opus'), reason: 'diversity' }, { ref: claude('sonnet'), reason: 'diversity' }] });
    expect(await t.created('two')).toEqual(await t.inSnapshot('two'));
  });

  it('02 §7.2: mọi mục của reviewer trùng implementer → validation_failed, lý do diversity từng mục, không tạo session', async () => {
    const t = boot();
    await t.call('command', 'role.save', { id: 'tester', base: 'implementer', label: 'T', chain: [claude('sonnet')] });
    await t.call('command', 'settings.update', chains({ chain: [claude('opus'), claude('sonnet')] }));
    const skipped = [{ ref: claude('opus'), reason: 'diversity' }, { ref: claude('sonnet'), reason: 'diversity' }];
    expect(await t.preview('two')).toMatchObject({ selected: null, skipped });
    const r = await t.raw('command', 'session.create', { workflowId: 'two', request: 'x' });
    expect(r).toMatchObject({ ok: false, error: { code: 'validation_failed', reason: 'agent_unavailable' } });
    expect((r.error as { agentErrors: object }).agentErrors).toEqual({ reviewer: skipped });
    expect(t.sessions()).toBe(0);
  });

  it('02 §7.2: diversity none → được trùng; provider → bỏ mọi model Claude', async () => {
    const t = boot();
    await t.call('command', 'settings.update', { ...chains({ chain: [claude('opus')], diversity: 'none' }), security: { readScope: 'unrestricted' } });
    expect(await t.created('pair')).toMatchObject({ ref: claude('claude-opus-x'), skipped: [] });
    t.login();
    await t.call('command', 'settings.update', chains({ chain: [claude('sonnet'), { provider: 'codex', model: 'default' }], diversity: 'provider' }));
    expect(await t.created('pair')).toMatchObject({ ref: { provider: 'codex' }, skipped: [{ ref: claude('sonnet'), reason: 'diversity' }] });
    // Snapshot ghi thêm `diversity` khác mặc định, để dự phòng lúc chạy (F06 R5b) so đúng mức.
    expect(await t.created('pair')).toEqual({ ...(await t.inSnapshot('pair')), diversity: 'provider' });
  });

  it('AC-12-18, AC-12-19 (engine): chuỗi chỉ có Codex chưa đăng nhập → Xem trước không chọn được, session.create từ chối và nêu đúng vai trò, lý do', async () => {
    const t = boot();
    await t.call('command', 'settings.update', { agents: { roles: { reviewer: { chain: [{ provider: 'codex', model: 'default' }] } } } });
    expect(await t.preview('solo')).toMatchObject({ selected: null, skipped: [{ reason: 'not_logged_in' }] });
    expect(await t.raw('command', 'session.create', { workflowId: 'solo', request: 'x' })).toMatchObject({
      ok: false, error: { code: 'validation_failed', reason: 'agent_unavailable', agentErrors: { reviewer: [{ ref: { provider: 'codex', model: 'default' }, reason: 'not_logged_in' }] } },
    });
  });
});
