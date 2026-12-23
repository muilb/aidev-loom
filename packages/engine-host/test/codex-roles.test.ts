// T-06-32 (02 §7.2, §7.3, §12.1; F06 AC-06-11, AC-06-18, AC-06-20): engine thật + git thật — `allowUnscopedProviders` mở provider
// không ép được phạm vi đọc ở mọi đường (agents.resolve, Xem trước, session.create, chat.setAgent, lượt agent) cùng một luật, và
// Codex không gán được cho vai trò base implementer (Settings, ghi đè của project, `.aidev/roles.yaml`).
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AgentEvent, AuditKeyring } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { createFakeProvider, fakeManifest } from '@aidev/provider-fake';
import { afterEach, describe, expect, it } from 'vitest';
import { gitConfigReader } from '../src/config.ts';
import { defaultEngineGit, type Engine, startEngine } from '../src/index.ts';
import { projectAgentConfig } from '../src/roles.ts';
import { tempHome } from './helpers.ts';

const T = { timeout: 60_000 };
const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const CODEX = { provider: 'codex', model: 'fake-large' };
const FAKE = { provider: 'fake', model: 'fake-large' };
const QUERIES = new Set(['agents.resolve', 'workflow.preview', 'roles.list', 'settings.get', 'projects.list']);
const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

interface Res { ok: boolean; output?: unknown; error?: { code: string; reason?: string; fieldErrors?: Record<string, string>; agentErrors?: Record<string, { reason: string }[]> } }
type Role = { role: string; selected: { provider: string } | null; skipped: { reason: string; detail?: string }[] };

async function setup() {
  const repo = tempHome('codex repo ');
  git(repo, 'init', '-q', '-b', 'main');
  /** Ghi file `.aidev/` rồi commit (cấu hình chỉ đọc ở commit). */
  const commit = (file: string, body: string) => {
    fs.mkdirSync(path.join(repo, '.aidev'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.aidev', file), body);
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', file);
    return git(repo, 'rev-parse', 'HEAD');
  };
  commit('project.yaml', 'schema: aidev/project@1\n');
  const errors: unknown[] = [];
  const g = defaultEngineGit(tempHome(), (e) => errors.push(e));
  if (!g) throw new Error('không có git');
  const done: AgentEvent = { type: 'done', sdkSessionId: 'f', finalText: 'xong' };
  const script = [{ kind: 'event' as const, event: done }];
  const codex = createFakeProvider({ id: 'codex', manifest: { roles: ['reviewer', 'planner', 'assistant'], capabilities: { ...fakeManifest().capabilities, write: false, readScope: 'none' } }, script });
  const providers = createProviderRegistry();
  providers.register(createFakeProvider({ script }));
  providers.register(codex);
  const engine = startEngine({ aidevHome: tempHome(), keyring: RING, dbFile: ':memory:', providers, git: g, onError: (e) => errors.push(e) });
  engines.push(engine);
  let seq = 0;
  const raw = async (name: string, input: unknown) =>
    (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind: QUERIES.has(name) ? 'query' : 'command', name, input } as never)) as Res;
  const call = async <R>(name: string, input: unknown): Promise<R> => {
    const r = await raw(name, input);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return r.output as R;
  };
  const chain = (...c: object[]) => ({ agents: { roles: { assistant: { chain: c } } } });
  await call('settings.update', chain(CODEX));
  const projectId = (await call<{ project: { id: string } }>('project.register', { path: repo })).project.id;
  const db = engine.services.db;
  const state = (id: string) => db.prepare('SELECT state AS s FROM sessions WHERE id = ?').get<{ s: string }>(id)?.s;
  const chat = async () => {
    const { session } = await call<{ session: { id: string } }>('session.create', { workflowId: 'chat', projectId, request: 'x' });
    await expect.poll(() => state(session.id), { timeout: 30_000 }).toMatch(/waiting|failed/);
    return session.id;
  };
  const assistant = (roles: Role[]) => roles.find((r) => r.role === 'assistant');
  return {
    projectId, raw, call, commit, codex, config: projectAgentConfig(engine.services, { config: gitConfigReader(g, (e) => errors.push(e)) }), chat, state, errors,
    app: (...c: object[]) => call('settings.update', chain(...c)),
    project: (settings: unknown) => raw('project.update', { projectId, settings }),
    /** Snapshot của session: agent theo vai trò và phạm vi đọc. */
    snapshot(id: string) {
      const r = db.prepare('SELECT w.agents_json AS a, w.policy_json AS p FROM sessions s JOIN workflow_snapshots w ON w.hash = s.workflow_snapshot WHERE s.id = ?').get<{ a: string; p: string }>(id);
      return { agents: JSON.parse(r?.a ?? '{}') as Record<string, object>, readScope: (JSON.parse(r?.p ?? '{}') as { readScope?: object }).readScope };
    },
    send: async (sessionId: string) => {
      await call('input.submit', { sessionId, text: 'tiếp' });
      await expect.poll(() => state(sessionId), { timeout: 30_000 }).toMatch(/waiting|failed/);
    },
    /** Lý do Codex bị loại cho vai trò `assistant`; null = được chọn. Mọi đường phải ra cùng kết quả. */
    async refused(): Promise<string | null> {
      const viaResolve = assistant((await call<{ roles: Role[] }>('agents.resolve', { projectId })).roles);
      const viaPreview = assistant((await call<{ agents: Role[] }>('workflow.preview', { id: 'chat', projectId, params: {} })).agents);
      const created = await raw('session.create', { workflowId: 'chat', projectId, request: 'x' });
      const reason = viaResolve?.skipped[0]?.reason ?? null;
      expect(viaPreview).toEqual(viaResolve);
      expect(created.ok ? null : created.error?.agentErrors?.['assistant']?.[0]?.reason, 'session.create').toBe(reason);
      if (reason !== null) expect(viaResolve?.skipped[0]?.detail).toContain('không ép được phạm vi đọc');
      return reason;
    },
  };
}

describe('engine-host — Codex và allowUnscopedProviders (T-06-32)', () => {
  it('AC-06-18: worktree chưa bật → mọi đường loại Codex; bật → chọn được, chạy được, snapshot ghi cờ cảnh báo; nhóm cấm → loại lại', T, async () => {
    const t = await setup();
    expect(await t.refused()).toBe('read_scope');
    expect(t.codex.calls).toEqual([]);
    expect(await t.project({ allowUnscopedProviders: true })).toMatchObject({ ok: true });
    expect(await t.refused()).toBeNull();
    const id = await t.chat();
    expect(t.state(id)).toBe('waiting');
    expect(t.codex.calls.length).toBeGreaterThan(0);
    expect(t.snapshot(id)).toMatchObject({ agents: { assistant: { ref: CODEX, unscoped: true } }, readScope: { readScope: 'worktree', allowUnscoped: true } });
    // Agent ép được phạm vi đọc trong cùng project: không có cờ cảnh báo của agent.
    await t.app(FAKE);
    expect(t.snapshot(await t.chat()).agents['assistant']).not.toHaveProperty('unscoped');
    await t.app(CODEX);

    t.commit('project.yaml', 'schema: aidev/project@1\nrestrict:\n  allow_unscoped_providers: false\n');
    expect(await t.refused()).toBe('read_scope');
    t.commit('project.yaml', 'schema: aidev/project@1\nrestrict:\n  min_read_scope: worktree\n');
    expect(await t.refused()).toBeNull();
    expect(t.errors).toEqual([]);
  });

  it('02 §12.1, AC-06-18: nhóm chỉ cấm ở commit cấu hình của session (base khác HEAD) → vẫn siết; file ở đó không đọc được → chặt nhất', T, async () => {
    const t = await setup();
    const yaml = (restrict: string) => t.commit('project.yaml', `schema: aidev/project@1\n${restrict}`);
    const forbid = yaml('restrict:\n  allow_unscoped_providers: false\n');
    const min = yaml('restrict:\n  min_read_scope: worktree\n');
    const broken = yaml('restrict: [sai]\n');
    const head = yaml('');
    const at = async (sha?: string) => {
      const { readScope, allowUnscoped = false } = await t.config.readScope(t.projectId, sha);
      return [readScope, allowUnscoped];
    };
    await t.project({ allowUnscopedProviders: true });
    expect([await at(), await at(head), await at(min), await at(forbid), await at(broken)]).toEqual([
      ['worktree', true], ['worktree', true], ['worktree', true], ['worktree', false], ['worktree', false],
    ]);
    await t.project({ allowUnscopedProviders: false, readScope: 'unrestricted' });
    expect([await at(head), await at(min), await at(broken)]).toEqual([['unrestricted', false], ['worktree', false], ['worktree', false]]);
  });

  it('AC-06-18, INV-04: tắt cờ → lượt kế tiếp của session Codex đang mở không chạy; bật lại không mở cho chat tạo lúc cờ tắt', T, async () => {
    const t = await setup();
    await t.project({ allowUnscopedProviders: true });
    const id = await t.chat();
    const ran = t.codex.calls.length;
    await t.project({ allowUnscopedProviders: false });
    await t.send(id);
    expect([t.state(id), t.codex.calls.length]).toEqual(['failed', ran]);

    await t.app(FAKE);
    const tight = await t.chat();
    const toCodex = (sessionId: string) => t.raw('chat.setAgent', { sessionId, ...CODEX });
    const denied = { ok: false, error: { code: 'validation_failed', agentErrors: { assistant: [{ reason: 'read_scope' }] } } };
    expect(await toCodex(tight)).toMatchObject(denied);
    await t.project({ allowUnscopedProviders: true });
    expect(await toCodex(tight)).toMatchObject(denied);
    const open = await t.chat();
    expect(await toCodex(open)).toMatchObject({ ok: true });
    await t.send(open);
    expect([t.state(open), t.codex.calls.length]).toEqual(['waiting', ran + 1]);
  });
});

describe('engine-host — Codex không làm implementer (T-06-32)', () => {
  it('AC-06-11, AC-06-20: settings.update, project.update (vai trò gốc, vai trò tuỳ chỉnh của app và của project) → lỗi, chuỗi cũ giữ nguyên', T, async () => {
    const t = await setup();
    t.commit('roles.yaml', 'schema: aidev/roles@1\nroles:\n  builder:\n    base: implementer\n    label: B\n  docs:\n    base: assistant\n    label: D\n');
    await t.call('role.save', { id: 'tester', base: 'implementer', label: 'T', chain: [FAKE] });
    await t.call('settings.update', { agents: { roles: { implementer: { chain: [FAKE] } } } });
    const bad = (field: string) => ({ ok: false, error: { code: 'invalid_input', reason: 'role_capability', fieldErrors: { [`${field}.chain.0`]: 'role_not_supported' } } });
    const codex = { chain: [CODEX] };
    expect(await t.raw('settings.update', { agents: { roles: { implementer: codex } } })).toMatchObject(bad('agents.roles.implementer'));
    expect(await t.raw('role.save', { id: 'tester', base: 'implementer', label: 'T', chain: [CODEX] })).toMatchObject({ ok: false, error: { reason: 'role_capability', fieldErrors: { 'chain.0': 'role_not_supported' } } });
    const s = await t.call<{ agents: { roles: object; customRoles: { chain: object[] }[] } }>('settings.get', {});
    expect(s.agents.roles).toMatchObject({ implementer: { chain: [FAKE] } });
    expect(s.agents.customRoles[0]?.chain).toEqual([FAKE]);

    expect(await t.project({ agents: { roles: { implementer: { chain: [FAKE] } } } })).toMatchObject({ ok: true });
    for (const role of ['implementer', 'tester', 'builder']) {
      expect(await t.project({ namespace: 'mai', agents: { roles: { [role]: codex } } }), role).toMatchObject(bad(`settings.agents.roles.${role}`));
    }
    expect(await t.project({ agents: { roles: { docs: codex, reviewer: codex } } })).toMatchObject({ ok: true });
    const { items } = await t.call<{ items: { project: { settings: { namespace: string | null; agents: { roles: object } } } }[] }>('projects.list', {});
    expect(items[0]?.project.settings).toMatchObject({ namespace: null, agents: { roles: { implementer: { chain: [FAKE] }, docs: codex, reviewer: codex } } });
  });

  it('AC-06-11: .aidev/roles.yaml gán Codex cho vai trò base implementer → roles.list nêu lỗi, vai trò không dùng được dù app có vai trò cùng id', T, async () => {
    const t = await setup();
    await t.call('role.save', { id: 'tester', base: 'implementer', label: 'T', chain: [FAKE] });
    const resolved = async () => (await t.call<{ roles: Role[] }>('agents.resolve', { projectId: t.projectId })).roles.find((r) => r.role === 'tester')?.selected ?? null;
    expect(await resolved()).toEqual(FAKE);
    t.commit('roles.yaml', 'schema: aidev/roles@1\nroles:\n  tester:\n    base: implementer\n    label: T\n    chain: [codex/fake-large]\n');
    const { items, errors } = await t.call<{ items: { source: string }[]; errors: { path: string; roleId: string; message: string }[] }>('roles.list', { projectId: t.projectId });
    expect(items.filter((i) => i.source === 'project')).toEqual([]);
    expect(errors).toMatchObject([{ path: '/roles/tester/chain/0', roleId: 'tester', message: expect.stringContaining('codex không ghi được file') }]);
    expect(await resolved()).toBeNull();
  });
});
