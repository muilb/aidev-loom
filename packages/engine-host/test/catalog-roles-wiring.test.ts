// T-12-20 (phần catalog): engine thật + git thật — workflow dùng vai trò tuỳ chỉnh (app hoặc `.aidev/roles.yaml` của
// project) tạo được session; vai trò chưa khai báo / base không hợp bước → Xem trước và `session.create` cùng lỗi
// `validation_failed` `workflow_invalid` (02 §3.8 quy tắc 8). Project có ghi đè chuỗi / `restrict.providers` → Xem trước
// và `session.create` ra cùng agent / cùng lỗi (AC-02-06).
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AgentResolution, AuditKeyring } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { createFakeProvider } from '@aidev/provider-fake';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultEngineGit, echoScript, type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };

const workflow = (id: string, role: string, profile = 'read-only') => `schema: aidev/workflow@1
id: ${id}
title: ${id}
workspace: none
input:
  request: required
steps:
  - id: s
    uses: agent
    with:
      role: ${role}
      profile: ${profile}
      prompt: "xem"
`;

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function repo(files: Record<string, string> = {}): string {
  const work = tempHome('aidev catroles ');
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

type Res = { ok: boolean; output?: Record<string, unknown>; error?: Record<string, unknown> & { code: string; reason?: string } };
type Snap = { ok: true; ref: { provider: string; model: string }; skipped: { ref: unknown; reason: string }[] };

/** `more`: file workflow thêm vào thư mục built-in của test (id → nội dung). */
function boot(more: Record<string, string> = {}) {
  const errors: unknown[] = [];
  const g = defaultEngineGit(tempHome(), (e) => errors.push(e));
  if (!g) throw new Error('không có git');
  const wfDir = tempHome('aidev wf ');
  fs.writeFileSync(path.join(wfDir, 'sec.yaml'), workflow('sec', 'sec-review'));
  fs.writeFileSync(path.join(wfDir, 'docs.yaml'), workflow('docs', 'docs'));
  fs.writeFileSync(path.join(wfDir, 'ghost.yaml'), workflow('ghost', 'ghost'));
  fs.writeFileSync(path.join(wfDir, 'rv.yaml'), workflow('rv', 'reviewer'));
  fs.writeFileSync(path.join(wfDir, 'secchat.yaml'), workflow('secchat', 'sec-review', 'chat'));
  const own = (id: string, role: string, extra: string) => fs.writeFileSync(path.join(wfDir, `${id}.yaml`), `${workflow(id, role)}      agent: codex/fake-large\n${extra}`);
  fs.writeFileSync(path.join(wfDir, 'fix.yaml'), workflow('fix', 'fixer'));
  own('cximpl', 'fixer', '');
  own('cxturns', 'planner', '      max_turns: 3\n');
  for (const [id, body] of Object.entries(more)) fs.writeFileSync(path.join(wfDir, `${id}.yaml`), body);
  const providers = createProviderRegistry();
  const fake = createFakeProvider({ script: echoScript });
  providers.register(fake);
  // Giả Codex: không ghi file, không áp được max_turns.
  const { manifest } = fake;
  providers.register({ ...fake, manifest: { ...manifest, id: 'codex', roles: ['planner', 'reviewer', 'assistant'], capabilities: { ...manifest.capabilities, write: false, maxTurns: false } } });
  const engine = startEngine({ aidevHome: tempHome(), keyring: RING, dbFile: ':memory:', providers, git: g, workflowsDir: wfDir, hiddenWorkflows: [], onError: (e) => errors.push(e) });
  engines.push(engine);
  let seq = 0;
  const call = async (kind: 'query' | 'command', name: string, input: unknown) =>
    (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as Res;
  const register = async (work: string) => ((await call('command', 'project.register', { path: work })).output as { project: { id: string } }).project.id;
  const preview = (id: string, projectId?: string) => call('query', 'workflow.preview', { id, ...(projectId ? { projectId } : {}) });
  const create = (workflowId: string, projectId?: string) => call('command', 'session.create', { workflowId, request: 'xem', ...(projectId ? { projectId } : {}) });
  /** Agent trong snapshot của session vừa tạo (cái session chạy thật). */
  const snapshotAgents = (sessionId: string) => {
    const row = engine.services.db
      .prepare('SELECT w.agents_json AS a FROM sessions s JOIN workflow_snapshots w ON w.hash = s.workflow_snapshot WHERE s.id = ?')
      .get<{ a: string }>(sessionId);
    return JSON.parse(row?.a ?? '{}') as Record<string, Snap>;
  };
  const sessionsCount = () => engine.services.db.prepare('SELECT COUNT(*) AS n FROM sessions').get<{ n: number }>()?.n;
  return { call, register, preview, create, snapshotAgents, sessionsCount, errors };
}

const sessionId = (r: Res) => ((r.output as { session?: { id: string } }).session?.id ?? (r.output as { id: string }).id);
const agentsOf = (r: Res) => (r.output as { agents: AgentResolution[] }).agents;
const FAKE = { provider: 'fake', model: 'fake-large' };
const UNDECLARED = { code: 'validation_failed', reason: 'workflow_invalid', fieldErrors: { 'steps.0.with.role': 'role_undeclared' } };

describe('engine-host — vai trò tuỳ chỉnh ở catalog / session.create (T-12-20, 02 §3.8 quy tắc 8)', () => {
  it('vai trò cấp app: chưa khai báo → Xem trước và session.create cùng lỗi; khai báo rồi → tạo được, snapshot = Xem trước', async () => {
    const { call, preview, create, snapshotAgents, sessionsCount, errors } = boot();
    const listed = (await call('query', 'workflow.list', {})).output as { items: { id: string }[] };
    // Catalog không còn bỏ workflow dùng vai trò tuỳ chỉnh lúc nạp.
    expect(listed.items.map((i) => i.id)).toEqual(expect.arrayContaining(['sec', 'docs', 'ghost', 'secchat']));
    expect((await preview('sec')).error).toMatchObject(UNDECLARED);
    expect((await create('sec')).error).toMatchObject(UNDECLARED);
    expect(sessionsCount()).toBe(0);

    await call('command', 'settings.update', { agents: { roles: { reviewer: { chain: [FAKE] } } } });
    expect((await call('command', 'role.save', { id: 'sec-review', base: 'reviewer', label: 'Bảo mật' })).ok).toBe(true);
    const pv = agentsOf(await preview('sec'));
    expect(pv).toEqual([{ role: 'sec-review', base: 'reviewer', selected: FAKE, skipped: [], remaining: [] }]);
    const created = await create('sec');
    expect(created.ok).toBe(true);
    const snap = snapshotAgents(sessionId(created))['sec-review'];
    expect(snap?.ref).toEqual(pv[0]?.selected);
    // Base `reviewer` trên bước `chat` → không hợp bước, cả hai cùng lỗi.
    const mismatch = { code: 'validation_failed', reason: 'workflow_invalid', fieldErrors: { 'steps.0.with.role': 'role_needs_assistant' } };
    expect((await preview('secchat')).error).toMatchObject(mismatch);
    expect((await create('secchat')).error).toMatchObject(mismatch);
    // Vai trò không tồn tại ở đâu cả → vẫn từ chối.
    expect((await preview('ghost')).error).toMatchObject(UNDECLARED);
    expect((await create('ghost')).error).toMatchObject(UNDECLARED);
    expect(sessionsCount()).toBe(1);
    expect(errors).toEqual([]);
  });

  it('vai trò của project (.aidev/roles.yaml): có project → tạo được; không project / project khác → cùng lỗi chưa khai báo', async () => {
    const { call, register, preview, create, snapshotAgents, sessionsCount, errors } = boot();
    await call('command', 'settings.update', { agents: { roles: { reviewer: { chain: [FAKE] } } } });
    const withRoles = await register(repo({ '.aidev/roles.yaml': 'schema: aidev/roles@1\nroles:\n  docs:\n    base: reviewer\n    label: Docs\n' }));
    const plain = await register(repo());
    for (const pid of [undefined, plain]) {
      expect((await preview('docs', pid)).error).toMatchObject(UNDECLARED);
      expect((await create('docs', pid)).error).toMatchObject(UNDECLARED);
    }
    expect(sessionsCount()).toBe(0);
    const pv = agentsOf(await preview('docs', withRoles));
    // Chuỗi rỗng → chuỗi của base `reviewer` (cài đặt app).
    expect(pv).toEqual([{ role: 'docs', base: 'reviewer', selected: FAKE, skipped: [], remaining: [] }]);
    const created = await create('docs', withRoles);
    expect(created.error).toBeUndefined();
    const snap = snapshotAgents(sessionId(created))['docs'];
    expect(snap?.ref).toEqual(pv[0]?.selected);
    expect(snap?.skipped.map((s) => s.reason)).toEqual(pv[0]?.skipped.map((s) => s.reason));
    expect(errors).toEqual([]);
  });

  it('AC-12-49: khai sai file hướng dẫn → Xem trước và session.create cùng báo role_instructions_invalid, kể cả khi app có vai trò cùng id', async () => {
    const { call, register, preview, create, sessionsCount } = boot();
    await call('command', 'settings.update', { agents: { roles: { reviewer: { chain: [FAKE] } } } });
    expect((await call('command', 'role.save', { id: 'docs', base: 'reviewer', label: 'Docs của app' })).ok).toBe(true);
    const roles = (file: string) => ({ '.aidev/roles.yaml': `schema: aidev/roles@1\nroles:\n  docs:\n    base: reviewer\n    label: Docs\n    instructions: ${file}\n` });
    const bad = await register(repo(roles('../docs.md')));
    const error = { code: 'validation_failed', reason: 'workflow_invalid', fieldErrors: { 'steps.0.with.role': 'role_instructions_invalid' } };
    expect((await preview('docs', bad)).error).toMatchObject(error);
    expect((await create('docs', bad)).error).toMatchObject(error);
    expect(sessionsCount()).toBe(0);
    // Khai đúng thì vai trò dùng được. Workflow ở đây là built-in, không qua cổng tin cậy, nên nội dung file chưa ai duyệt không được
    // chạy (INV-21); đường tạo được session nằm ở role-instructions.test.ts.
    const good = await register(repo({ ...roles('roles/docs.md'), '.aidev/roles/docs.md': 'Chưa ai duyệt' }));
    expect((await preview('docs', good)).error).toBeUndefined();
    expect((await create('docs', good)).error).toMatchObject({ code: 'validation_failed', fieldErrors: { 'steps.0.with.role': 'not_found' } });
    expect(sessionsCount()).toBe(0);
  });

  it.each([['YAML hỏng', 'roles: [\n'], ['schema mới hơn app', 'schema: aidev/roles@9\nroles: {}\n']])('T-12-67: cả roles.yaml không đọc được (%s) → vai trò tuỳ chỉnh không tạo được session, kể cả vai trò của app; vai trò gốc vẫn chạy', async (_n, body) => {
    const { call, register, preview, create, sessionsCount } = boot();
    await call('command', 'settings.update', { agents: { roles: { reviewer: { chain: [FAKE] } } } });
    expect((await call('command', 'role.save', { id: 'docs', base: 'reviewer', label: 'Docs của app' })).ok).toBe(true);
    const id = await register(repo({ '.aidev/roles.yaml': body }));
    const error = { code: 'validation_failed', reason: 'workflow_invalid', fieldErrors: { 'steps.0.with.role': 'roles_file_invalid' } };
    expect((await preview('docs', id)).error).toMatchObject(error);
    expect((await create('docs', id)).error).toMatchObject(error);
    expect(sessionsCount()).toBe(0);
    expect((await create('rv', id)).error).toBeUndefined();
    // Project không có file thì vai trò của app dùng được như trước.
    expect((await create('docs', await register(repo()))).error).toBeUndefined();
  });

  it('AC-02-06: project ghi đè chuỗi reviewer → Xem trước và session.create cùng agent; restrict.providers → cùng lỗi team_restricted', async () => {
    const { call, register, preview, create, snapshotAgents, errors } = boot();
    const other = FAKE;
    await call('command', 'settings.update', { agents: { roles: { reviewer: { chain: [FAKE] } } } });
    const projectId = await register(repo());
    expect((await call('command', 'project.update', { projectId, settings: { agents: { roles: { reviewer: { chain: [{ provider: 'fake', model: 'khong-co' }, other] } } } } })).ok).toBe(true);
    const pv = agentsOf(await preview('rv', projectId));
    expect(pv).toMatchObject([{ role: 'reviewer', selected: other, skipped: [{ reason: 'model_not_found' }] }]);
    // Không project → theo app (không có mục bị bỏ).
    expect(agentsOf(await preview('rv'))).toMatchObject([{ selected: FAKE, skipped: [] }]);
    const created = await create('rv', projectId);
    expect(created.ok).toBe(true);
    const snap = snapshotAgents(sessionId(created))['reviewer'];
    expect(snap?.ref).toEqual(other);
    expect(snap?.skipped.map((s) => s.reason)).toEqual(['model_not_found']);

    const restricted = await register(repo({ '.aidev/project.yaml': 'schema: aidev/project@1\nrestrict:\n  providers: [claude]\n' }));
    expect(agentsOf(await preview('rv', restricted))).toEqual([
      { role: 'reviewer', base: 'reviewer', selected: null, skipped: [{ ref: FAKE, reason: 'team_restricted', detail: expect.any(String) }], remaining: [] },
    ]);
    const blocked = await create('rv', restricted);
    expect(blocked.error).toMatchObject({ code: 'validation_failed', reason: 'agent_unavailable', agentErrors: { reviewer: [{ ref: FAKE, reason: 'team_restricted' }] } });
    expect(errors).toEqual([]);
  });

  it('AC-06-11, AC-06-34 (T-06-33): bước ép Codex cho vai trò base implementer → Xem trước và session.create cùng lỗi; max_turns với Codex → chỉ cảnh báo, vẫn tạo được session', async () => {
    const { call, register, preview, create, snapshotAgents, sessionsCount, errors } = boot();
    expect((await call('command', 'role.save', { id: 'fixer', base: 'implementer', label: 'Sửa' })).ok).toBe(true);
    const projectId = await register(repo());
    const bad = { code: 'validation_failed', reason: 'workflow_invalid', fieldErrors: { 'steps.0.with.agent': 'provider_cannot_write' } };
    for (const pid of [undefined, projectId]) {
      expect((await preview('cximpl', pid)).error).toMatchObject(bad);
      expect((await create('cximpl', pid)).error).toMatchObject(bad);
    }
    expect([sessionsCount(), errors]).toEqual([0, []]);
    expect(agentsOf(await preview('cxturns', projectId))).toMatchObject([{ selected: { provider: 'codex' } }]);
    expect(errors.map(String)).toEqual([expect.stringContaining('cxturns.yaml, cảnh báo: bước s: Codex không áp được max_turns')]);
    expect(snapshotAgents(sessionId(await create('cxturns', projectId)))['planner']?.ref).toMatchObject({ provider: 'codex' });
  });

  it('T-12-21: hai bước cùng vai trò khai agent khác nhau, hay chỉ một bước khai → Xem trước và session.create cùng lỗi nêu hai bước; cùng agent → tạo được, giống Xem trước', async () => {
    const [one, two] = ['s', 's2'].map((id) => `  - id: ${id}\n    uses: agent\n    with: { role: reviewer, profile: read-only, prompt: "xem"`);
    const twice = (id: string, a: string, b: string) => `${workflow(id, 'reviewer').split('steps:\n')[0]}steps:\n${one}${a} }\n${two}${b} }\n`;
    const { call, register, preview, create, snapshotAgents, sessionsCount, errors } = boot({
      haikhac: twice('haikhac', ', agent: fake/fake-large', ', agent: codex/fake-large'),
      haithieu: twice('haithieu', ', agent: fake/fake-large', ''),
      haigiong: twice('haigiong', ', agent: fake/fake-large', ', agent: [fake/fake-large]'),
    });
    await call('query', 'workflow.list', {});
    expect(errors.map(String)).toEqual(['haikhac', 'haithieu'].map((f) => expect.stringContaining(`${f}.yaml bị bỏ qua: steps.1.with.agent: vai trò reviewer`)));
    const projectId = await register(repo());
    const bad = { code: 'validation_failed', reason: 'workflow_invalid', fieldErrors: { 'steps.1.with.agent': 'role_agent_conflict' }, message: expect.stringContaining('vai trò reviewer: bước s2 phải khai agent giống bước s') };
    for (const pid of [undefined, projectId]) {
      for (const id of ['haikhac', 'haithieu']) {
        expect((await preview(id, pid)).error, id).toMatchObject(bad);
        expect((await create(id, pid)).error, id).toMatchObject(bad);
      }
    }
    expect(sessionsCount()).toBe(0);
    expect(agentsOf(await preview('haigiong', projectId))).toMatchObject([{ role: 'reviewer', selected: FAKE }]);
    expect(snapshotAgents(sessionId(await create('haigiong', projectId)))['reviewer']?.ref).toEqual(FAKE);
  });

  it('AC-06-11 (T-06-32): .aidev/roles.yaml gán Codex cho vai trò base implementer → Xem trước và session.create cùng lỗi, không lặng lẽ dùng vai trò cùng id của app', async () => {
    const { call, register, preview, create, sessionsCount, errors } = boot();
    expect((await call('command', 'role.save', { id: 'fixer', base: 'implementer', label: 'Sửa', chain: [FAKE] })).ok).toBe(true);
    const roles = (chain: string) => ({ '.aidev/roles.yaml': `schema: aidev/roles@1\nroles:\n  fixer:\n    base: implementer\n    label: Sửa\n    chain: [${chain}]\n` });
    const projectId = await register(repo(roles('fake/fake-large, codex/fake-large')));
    const bad = { code: 'validation_failed', reason: 'workflow_invalid', fieldErrors: { 'steps.0.with.role': 'role_capability' } };
    expect((await preview('fix', projectId)).error).toMatchObject(bad);
    expect((await create('fix', projectId)).error).toMatchObject(bad);
    expect(sessionsCount()).toBe(0);
    expect(agentsOf(await preview('fix', await register(repo(roles('fake/fake-large')))))).toMatchObject([{ role: 'fixer', selected: { provider: 'fake' } }]);
    expect(errors).toEqual([]);
  });
});
