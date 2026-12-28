// T-12-20: engine thật + git thật — tầng project của `resolveAgent`: ghi đè chuỗi (`project.update`), `restrict.providers`
// của `.aidev/project.yaml` (ràng buộc nhóm), vai trò của project; `agents.resolve({projectId})` và `session.create` dùng
// cùng một hàm nên cùng kết quả (AC-12-08); chuỗi toàn mục không dùng được → `validation_failed` chỉ rõ vai trò (AC-12-19).
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AuditKeyring } from '@aidev/contracts';
import { createProviderRegistry, runtimeOf } from '@aidev/kernel';
import { createFakeProvider } from '@aidev/provider-fake';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultEngineGit, echoScript, type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };

const WORKFLOW = `schema: aidev/workflow@1
id: rv
title: Review
workspace: none
input:
  request: required
steps:
  - id: review
    uses: agent
    with:
      role: reviewer
      profile: read-only
      prompt: "xem"
`;

/** Reviewer đứng trước một vai trò chỉ có trong `.aidev/roles.yaml`. */
const PAIR = WORKFLOW.replace('id: rv', 'id: pair') + `  - id: build
    uses: agent
    with: { role: builder, profile: read-only, prompt: "x" }
`;

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function repo(files: Record<string, string> = {}): string {
  const work = tempHome('aidev resolve ');
  git(work, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(work, 'a.txt'), '1\n');
  for (const [f, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(work, f)), { recursive: true });
    fs.writeFileSync(path.join(work, f), body);
  }
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'một');
  return work;
}

type Res = { ok: boolean; output?: Record<string, unknown>; error?: { code: string; reason?: string; details?: Record<string, unknown> } };
type Resolution = { role: string; base: string; selected: { provider: string; model: string } | null; skipped: { ref: { provider: string; model: string }; reason: string }[] };

function boot() {
  const errors: unknown[] = [];
  const g = defaultEngineGit(tempHome(), (e) => errors.push(e));
  if (!g) throw new Error('không có git');
  const wfDir = tempHome('aidev wf ');
  fs.writeFileSync(path.join(wfDir, 'rv.yaml'), WORKFLOW);
  fs.writeFileSync(path.join(wfDir, 'pair.yaml'), PAIR);
  const providers = createProviderRegistry();
  providers.register(createFakeProvider({ script: echoScript }));
  const engine = startEngine({ aidevHome: tempHome(), keyring: RING, dbFile: ':memory:', providers, git: g, workflowsDir: wfDir, hiddenWorkflows: [], onError: (e) => errors.push(e) });
  engines.push(engine);
  let seq = 0;
  const call = async (kind: 'query' | 'command', name: string, input: unknown) =>
    (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as Res;
  const register = async (work: string) => ((await call('command', 'project.register', { path: work })).output as { project: { id: string } }).project.id;
  const resolve = async (projectId?: string) => ((await call('query', 'agents.resolve', projectId ? { projectId } : {})).output as { roles: Resolution[] }).roles;
  return { engine, call, register, resolve, errors };
}

const reviewer = (roles: Resolution[]) => roles.find((r) => r.role === 'reviewer');
const FAKE = { provider: 'fake', model: 'fake-large' };

describe('engine-host — resolveAgent tầng project (T-12-20)', () => {
  it('AC-12-28: restrict.providers ở .aidev/project.yaml → agents.resolve và session.create bỏ provider ngoài danh sách (team_restricted)', async () => {
    const { engine, call, register, resolve, errors } = boot();
    const projectId = await register(repo({ '.aidev/project.yaml': 'schema: aidev/project@1\nrestrict:\n  providers: [claude]\n' }));
    await call('command', 'settings.update', { agents: { roles: { reviewer: { chain: [FAKE] } } } });
    expect(reviewer(await resolve())?.selected).toEqual({ provider: 'fake', model: 'fake-large' });
    expect(reviewer(await resolve(projectId))).toMatchObject({ selected: null, skipped: [{ ref: FAKE, reason: 'team_restricted' }] });

    // AC-12-19: không mục nào dùng được → session.create `validation_failed` chỉ rõ vai trò, không tạo session.
    const created = await call('command', 'session.create', { workflowId: 'rv', projectId, request: 'xem' });
    expect(created).toMatchObject({ ok: false, error: { code: 'validation_failed', reason: 'agent_unavailable' } });
    expect(JSON.stringify(created.error)).toContain('"reviewer":[{"ref":{"provider":"fake","model":"fake-large"},"reason":"team_restricted"}]');
    expect(engine.services.db.prepare('SELECT COUNT(*) AS n FROM sessions').get<{ n: number }>()?.n).toBe(0);
    // Không có project → không có ràng buộc nhóm → tạo được.
    expect((await call('command', 'session.create', { workflowId: 'rv', request: 'xem' })).ok).toBe(true);
    expect(errors).toEqual([]);
  });

  it('AC-12-29 / AC-12-19 (engine): project ghi đè chuỗi reviewer → resolve theo chuỗi project; toàn mục không dùng được → validation_failed', async () => {
    const { engine, call, register, resolve, errors } = boot();
    const projectId = await register(repo({
      '.aidev/roles.yaml': 'schema: aidev/roles@1\nroles:\n  docs:\n    base: assistant\n    label: Docs\n',
    }));
    const bad = { provider: 'fake', model: 'khong-co' };
    await call('command', 'settings.update', { agents: { roles: { reviewer: { chain: [FAKE] } } } });
    expect((await call('command', 'project.update', { projectId, settings: { agents: { roles: { reviewer: { chain: [bad] } } } } })).ok).toBe(true);
    expect(reviewer(await resolve(projectId))).toMatchObject({ selected: null, skipped: [{ ref: bad, reason: 'model_not_found' }] });
    expect(reviewer(await resolve())?.selected).not.toBeNull();
    // Vai trò của project (chuỗi rỗng) → chuỗi của base `assistant` (AC-12-20 phía project).
    const roles = await resolve(projectId);
    const { role: _r, ...assistant } = roles.find((r) => r.role === 'assistant') as Resolution;
    expect(roles.find((r) => r.role === 'docs')).toEqual({ ...assistant, role: 'docs' });
    // Resolver của runtime (session.create) cùng kết quả.
    expect(await runtimeOf(engine.services)?.agents.resolve('reviewer', { projectId })).toEqual({ ok: false, skipped: [{ ref: bad, reason: 'model_not_found' }] });
    const created = await call('command', 'session.create', { workflowId: 'rv', projectId, request: 'xem' });
    expect(created).toMatchObject({ ok: false, error: { code: 'validation_failed', reason: 'agent_unavailable' } });
    expect(JSON.stringify(created.error)).toContain('"reviewer":[{"ref":{"provider":"fake","model":"khong-co"},"reason":"model_not_found"}]');
    // Bỏ ghi đè → theo app, tạo được.
    expect((await call('command', 'project.update', { projectId, settings: { agents: { roles: { reviewer: null } } } })).ok).toBe(true);
    expect((await call('command', 'session.create', { workflowId: 'rv', projectId, request: 'xem' })).ok).toBe(true);
    expect(errors).toEqual([]);
  });

  it('AC-12-18 (engine), 02 §7.2: vai trò base implementer chỉ có trong .aidev/roles.yaml → reviewer của session khác model của nó', async () => {
    const { call, register, errors } = boot();
    const projectId = await register(repo({ '.aidev/roles.yaml': 'schema: aidev/roles@1\nroles:\n  builder:\n    base: implementer\n    label: B\n    chain: [fake/fake-large]\n' }));
    await call('command', 'settings.update', { agents: { roles: { reviewer: { chain: [FAKE] } } } });
    const created = await call('command', 'session.create', { workflowId: 'pair', projectId, request: 'xem' });
    expect(created).toMatchObject({ ok: false, error: { code: 'validation_failed', reason: 'agent_unavailable', agentErrors: { reviewer: [{ ref: FAKE, reason: 'diversity' }] } } });
    expect(errors).toEqual([]);
  });
});
