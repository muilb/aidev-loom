// T-12-47 (02 §3.10, INV-04): lúc tạo session, snapshot ghi định nghĩa vai trò tuỳ chỉnh và chuỗi agent đã giải; session đang
// chạy chỉ đọc snapshot. Đổi reviewer mặc định (AC-12-03) hoặc sửa chuỗi của vai trò tuỳ chỉnh (AC-12-23) giữa lúc session A
// đang chạy → bước sau của A vẫn dùng agent cũ, session B tạo sau dùng giá trị mới. Engine thật, provider giả `fake` và `codex`.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AgentRunInput, AuditKeyring, RoleDefinition } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { createFakeProvider, type FakeStep } from '@aidev/provider-fake';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultEngineGit, echoScript, type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const FAKE = { provider: 'fake', model: 'fake-large' };
const CODEX = { provider: 'codex', model: 'fake-large' };

/** Workflow hai bước agent cùng vai trò: bước đầu chờ (prompt có "chờ") để kịp đổi cài đặt khi session đang chạy. */
const twoSteps = (id: string, role: string) => `schema: aidev/workflow@1
id: ${id}
title: ${id}
workspace: none
input:
  request: required
steps:
  - id: s1
    uses: agent
    with:
      role: ${role}
      profile: read-only
      prompt: "chờ"
  - id: s2
    uses: agent
    with:
      role: ${role}
      profile: read-only
      prompt: "xem"
`;

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function repo(files: Record<string, string>): string {
  const work = tempHome('aidev snaproles ');
  git(work, 'init', '-q', '-b', 'main');
  for (const [f, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(work, f)), { recursive: true });
    fs.writeFileSync(path.join(work, f), body);
  }
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'một');
  return work;
}

type Res = { ok: boolean; output?: Record<string, unknown>; error?: Record<string, unknown> & { code: string } };

/** `withGit`: chỉ ca có project cần git thật (CI Windows); ca không project chạy engine không git. */
function boot(withGit = false) {
  const errors: unknown[] = [];
  const g = withGit ? defaultEngineGit(tempHome(), (e) => errors.push(e)) : null;
  if (withGit && !g) throw new Error('không có git');
  const wfDir = tempHome('aidev wf ');
  fs.writeFileSync(path.join(wfDir, 'rv.yaml'), twoSteps('rv', 'reviewer'));
  fs.writeFileSync(path.join(wfDir, 'sec.yaml'), twoSteps('sec', 'sec-review'));
  // Có worktree: session chốt base (commit cấu hình) theo branch người dùng chọn.
  fs.writeFileSync(path.join(wfDir, 'secwt.yaml'), twoSteps('secwt', 'sec-review').replace('workspace: none', 'workspace: worktree'));
  // Bước "chờ" giữ lượt 600 ms: đủ để đổi cài đặt trong lúc session A đang chạy, trước bước s2.
  const script = (input: AgentRunInput): FakeStep[] => [...(input.prompt.includes('chờ') ? [{ kind: 'delay', ms: 600 } as const] : []), ...echoScript(input)];
  const providers = createProviderRegistry();
  const fake = createFakeProvider({ script });
  providers.register(fake);
  // Giả Codex làm được reviewer (không ghi file): đổi sang nó thì thấy rõ agent nào chạy lượt nào.
  const { manifest } = fake;
  providers.register({ ...fake, manifest: { ...manifest, id: 'codex', roles: ['planner', 'reviewer', 'assistant'], capabilities: { ...manifest.capabilities, write: false } } });
  const engine = startEngine({ aidevHome: tempHome(), keyring: RING, dbFile: ':memory:', providers, git: g, workflowsDir: wfDir, hiddenWorkflows: [], onError: (e) => errors.push(e) });
  engines.push(engine);
  let seq = 0;
  const call = async (kind: 'query' | 'command', name: string, input: unknown) =>
    (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as Res;
  const create = async (workflowId: string, projectId?: string, extra: Record<string, unknown> = {}) => {
    const r = await call('command', 'session.create', { workflowId, request: 'xem', ...(projectId ? { projectId } : {}), ...extra });
    expect(r.error).toBeUndefined();
    return (r.output as { session: { id: string } }).session.id;
  };
  const state = async (sessionId: string) => ((await call('query', 'session.get', { sessionId })).output as { state?: string } | undefined)?.state;
  const waitFor = async (sessionId: string, ok: (st: string | undefined) => boolean) => {
    for (let i = 0; i < 1000; i++) {
      const st = await state(sessionId);
      if (ok(st)) return st;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error(`waitFor ${sessionId}: hết giờ (${await state(sessionId)})`);
  };
  const done = (sessionId: string) => waitFor(sessionId, (st) => st === 'succeeded' || st === 'failed' || st === 'cancelled');
  /** Lượt agent đã chạy của session, theo thứ tự bước. */
  const turns = (sessionId: string) =>
    engine.services.db
      .prepare('SELECT r.step_id AS step, t.provider AS provider, t.model AS model FROM agent_turns t JOIN step_runs r ON r.id = t.step_run_id WHERE r.session_id = ? ORDER BY t.started_at, r.step_id')
      .all<{ step: string; provider: string; model: string }>(sessionId);
  const snapshot = (sessionId: string) => {
    const row = engine.services.db
      .prepare('SELECT w.workflow_json AS w, w.agents_json AS a FROM sessions s JOIN workflow_snapshots w ON w.hash = s.workflow_snapshot WHERE s.id = ?')
      .get<{ w: string; a: string }>(sessionId);
    return {
      roles: (JSON.parse(row?.w ?? '{}') as { roles?: RoleDefinition[] }).roles ?? [],
      agents: JSON.parse(row?.a ?? '{}') as Record<string, { ref: { provider: string; model: string } }>,
    };
  };
  return { call, create, state, waitFor, done, turns, snapshot, errors };
}

const running = (st: string | undefined) => st === 'running';

describe('engine-host — snapshot vai trò và chuỗi agent lúc tạo session (T-12-47, 02 §3.10)', () => {
  it('AC-12-03: đổi reviewer mặc định khi session A đang chạy → A vẫn dùng agent cũ ở mọi bước; session B tạo sau dùng giá trị mới', async () => {
    const { call, create, waitFor, done, turns, snapshot, errors } = boot();
    expect((await call('command', 'settings.update', { agents: { roles: { reviewer: { chain: [FAKE] } } } })).ok).toBe(true);
    const a = await create('rv');
    await waitFor(a, running);
    expect((await call('command', 'settings.update', { agents: { roles: { reviewer: { chain: [CODEX] } } } })).ok).toBe(true);
    const b = await create('rv');
    expect(await done(a)).toBe('succeeded');
    expect(await done(b)).toBe('succeeded');
    // Bước s2 của A chạy SAU khi đổi cài đặt mà vẫn là agent của snapshot.
    expect(turns(a)).toEqual([{ step: 's1', ...FAKE }, { step: 's2', ...FAKE }]);
    expect(turns(b)).toEqual([{ step: 's1', ...CODEX }, { step: 's2', ...CODEX }]);
    expect(snapshot(a).agents['reviewer']?.ref).toEqual(FAKE);
    expect(snapshot(b).agents['reviewer']?.ref).toEqual(CODEX);
    expect(errors).toEqual([]);
  }, 30_000);

  it('AC-12-23: sửa chuỗi vai trò tuỳ chỉnh khi session A đang chạy → A theo định nghĩa và agent đã snapshot; B theo chuỗi mới', async () => {
    const { call, create, waitFor, done, turns, snapshot, errors } = boot();
    const before: RoleDefinition = { id: 'sec-review', base: 'reviewer', label: 'Bảo mật', chain: [FAKE] };
    const after: RoleDefinition = { ...before, chain: [CODEX] };
    expect((await call('command', 'role.save', before)).ok).toBe(true);
    // Vai trò workflow không dùng thì không vào snapshot.
    expect((await call('command', 'role.save', { id: 'docs', base: 'reviewer', label: 'Docs' })).ok).toBe(true);
    const a = await create('sec');
    // Định nghĩa vai trò tuỳ chỉnh vào snapshot ngay lúc tạo (vai trò gốc không ghi).
    expect(snapshot(a).roles).toEqual([before]);
    await waitFor(a, running);
    expect((await call('command', 'role.save', after)).ok).toBe(true);
    const b = await create('sec');
    expect(await done(a)).toBe('succeeded');
    expect(await done(b)).toBe('succeeded');
    expect(turns(a)).toEqual([{ step: 's1', ...FAKE }, { step: 's2', ...FAKE }]);
    expect(turns(b)).toEqual([{ step: 's1', ...CODEX }, { step: 's2', ...CODEX }]);
    expect(snapshot(a)).toEqual({ roles: [before], agents: { 'sec-review': expect.objectContaining({ ref: FAKE }) } });
    expect(snapshot(b)).toEqual({ roles: [after], agents: { 'sec-review': expect.objectContaining({ ref: CODEX }) } });
    // Xoá vai trò sau khi tạo: session cũ vẫn giữ định nghĩa đã snapshot.
    expect((await call('command', 'role.remove', { id: 'sec-review' })).ok).toBe(true);
    expect(snapshot(b).roles).toEqual([after]);
    expect(errors).toEqual([]);
  }, 30_000);

  it('02 §3.10: vai trò của project (.aidev/roles.yaml) ghi đè vai trò cùng id của app → snapshot ghi định nghĩa của project, cùng agent đã giải', async () => {
    const { call, create, done, turns, snapshot, errors } = boot(true);
    expect((await call('command', 'role.save', { id: 'sec-review', base: 'reviewer', label: 'Bảo mật', chain: [FAKE] })).ok).toBe(true);
    const projectId = ((await call('command', 'project.register', {
      path: repo({ '.aidev/roles.yaml': 'schema: aidev/roles@1\nroles:\n  sec-review:\n    base: reviewer\n    label: Bảo mật dự án\n    chain: [codex/fake-large]\n' }),
    })).output as { project: { id: string } }).project.id;
    const p = await create('sec', projectId);
    expect(snapshot(p).roles).toEqual([{ id: 'sec-review', base: 'reviewer', label: 'Bảo mật dự án', chain: [CODEX] }]);
    expect(snapshot(p).agents['sec-review']?.ref).toEqual(CODEX);
    // Không project → định nghĩa của app.
    const app = await create('sec');
    expect(snapshot(app).roles).toEqual([{ id: 'sec-review', base: 'reviewer', label: 'Bảo mật', chain: [FAKE] }]);
    expect(await done(p)).toBe('succeeded');
    expect(await done(app)).toBe('succeeded');
    expect(turns(p).map((t) => t.provider)).toEqual(['codex', 'codex']);
    expect(errors).toEqual([]);
  }, 30_000);

  it('02 §3.9, §3.10: vai trò của project đọc ở commit cấu hình đã chốt của session (base chọn), không phải commit cấu hình mặc định', async () => {
    const { call, create, done, snapshot, errors } = boot(true);
    const roles = (label: string, chain: string) => `schema: aidev/roles@1\nroles:\n  sec-review:\n    base: reviewer\n    label: ${label}\n    chain: [${chain}]\n`;
    const work = repo({ '.aidev/roles.yaml': roles('Bản main', 'codex/fake-large') });
    git(work, 'config', 'user.name', 'Dev');
    git(work, 'config', 'user.email', 'dev@example.invalid');
    git(work, 'checkout', '-q', '-b', 'khac');
    fs.writeFileSync(path.join(work, '.aidev/roles.yaml'), roles('Bản nhánh khác', 'fake/fake-large'));
    git(work, 'commit', '-q', '-am', 'hai');
    git(work, 'checkout', '-q', 'main');
    const projectId = ((await call('command', 'project.register', { path: work })).output as { project: { id: string } }).project.id;
    const s = await create('secwt', projectId, { base: { kind: 'local', branch: 'khac' } });
    expect(snapshot(s).roles).toEqual([{ id: 'sec-review', base: 'reviewer', label: 'Bản nhánh khác', chain: [FAKE] }]);
    expect(snapshot(s).agents['sec-review']?.ref).toEqual(FAKE);
    // Không chọn base → commit cấu hình mặc định (main).
    const m = await create('secwt', projectId);
    expect(snapshot(m).roles).toEqual([{ id: 'sec-review', base: 'reviewer', label: 'Bản main', chain: [CODEX] }]);
    await done(s);
    await done(m);
    expect(errors).toEqual([]);
  }, 60_000);
});
