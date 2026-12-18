// T-06-19 × T-06-13 × T-10-10: engine thật + git thật — bước `agent` (`defaults.recordHead`) mà agent tự `git commit`
// trong lượt → lõi ghi `head_after` = commit đó; bước sau failed resumable → `session.resume` không bị `head_moved`
// (02 §2.5: HEAD phải trùng commit cuối engine đã ghi).
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AgentEvent, AgentRunInput, AuditKeyring } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { createFakeProvider, type FakeStep } from '@aidev/provider-fake';
import { agentStep } from '@aidev/steps';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultEngineGit, type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();

const WORKFLOW = `schema: aidev/workflow@1
id: e2e-commit
title: E2E commit
workspace: worktree
input:
  request: required
steps:
  - id: code
    uses: agent
    with:
      role: implementer
      profile: workspace-write
      prompt: "sửa"
  - id: fix
    uses: agent
    with:
      role: implementer
      profile: workspace-write
      prompt: "sửa tiếp"
`;

function project(): string {
  const dir = path.join(tempHome('aidev repo '), 'web');
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'Dev');
  git(dir, 'config', 'user.email', 'dev@example.invalid');
  fs.writeFileSync(path.join(dir, 'a.txt'), '1\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'một');
  return dir;
}

const done = (input: AgentRunInput, text: string): FakeStep[] => {
  const events: AgentEvent[] = [
    { type: 'text', text },
    { type: 'usage', scope: 'call', input: 10, output: 5, cacheRead: 0, cacheWrite: 0 },
    { type: 'usage', scope: 'session_total', input: 10, output: 5, cacheRead: 0, cacheWrite: 0 },
    { type: 'done', sdkSessionId: input.resumeSessionId ?? 'fake-session', finalText: text },
  ];
  return events.map((event) => ({ kind: 'event', event }));
};

/** Lượt 1 (bước code): ghi file + `git commit` trong worktree. Lượt 2 (bước fix): lỗi `internal`. Lượt 3: ghi file. */
function script() {
  let n = 0;
  return (input: AgentRunInput): FakeStep[] => {
    n++;
    if (n === 1) {
      fs.writeFileSync(path.join(input.cwd, 'b.txt'), 'agent\n');
      git(input.cwd, 'add', '-A');
      git(input.cwd, 'commit', '-q', '-m', 'agent tự commit');
      return done(input, 'đã commit');
    }
    if (n === 2) return [{ kind: 'fail', message: 'lỗi giả', code: 'internal' }];
    fs.writeFileSync(path.join(input.cwd, 'c.txt'), 'sửa\n');
    return done(input, 'đã sửa');
  };
}

async function boot() {
  const errors: unknown[] = [];
  const home = tempHome();
  const g = defaultEngineGit(home, (e) => errors.push(e));
  if (!g) throw new Error('không có git');
  const wfDir = tempHome('aidev wf ');
  fs.writeFileSync(path.join(wfDir, 'e2e-commit.yaml'), WORKFLOW);
  const providers = createProviderRegistry();
  providers.register(createFakeProvider({ script: script() }));
  const engine = startEngine({ aidevHome: home, keyring: RING, dbFile: ':memory:', providers, git: g, workflowsDir: wfDir, hiddenWorkflows: [], onError: (e) => errors.push(e) });
  engines.push(engine);
  let seq = 0;
  const call = async (kind: 'query' | 'command', name: string, input: unknown) =>
    (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as {
      ok: boolean; output?: Record<string, unknown>; error?: { code: string; reason?: string; message?: string };
    };
  return { engine, call, errors };
}

async function waitState(call: Awaited<ReturnType<typeof boot>>['call'], sessionId: string, states: string[]): Promise<string> {
  for (let i = 0; i < 1500; i++) {
    const r = await call('query', 'session.get', { sessionId });
    const st = (r.output as { state?: string } | undefined)?.state;
    if (st && states.includes(st)) return st;
    await new Promise((res) => setTimeout(res, 20));
  }
  throw new Error(`waitState: hết giờ ${JSON.stringify((await call('query', 'session.get', { sessionId })).output).slice(0, 1500)}`);
}

describe('engine-host — agent tự commit trong lượt rồi resume (T-06-19, 02 §2.5)', () => {
  it('bước agent recordHead: head_after = commit agent tạo; bước sau failed resumable → session.resume không head_moved, chạy tiếp tới succeeded', async () => {
    expect(agentStep.defaults.recordHead).toBe(true);
    const repo = project();
    const { engine, call, errors } = await boot();
    expect(await call('command', 'settings.update', { agents: { roles: { implementer: { chain: [{ provider: 'fake', model: 'fake-large' }] } } } })).toMatchObject({ ok: true });
    const reg = await call('command', 'project.register', { path: repo });
    expect(reg.ok).toBe(true);
    const projectId = (reg.output as { project: { id: string } }).project.id;
    const created = await call('command', 'session.create', { workflowId: 'e2e-commit', projectId, request: 'thêm b', base: { kind: 'local', branch: 'main' } });
    expect(created).toMatchObject({ ok: true });
    const sessionId = (created.output as { session: { id: string } }).session.id;
    const st1 = await waitState(call, sessionId, ['failed', 'succeeded']).catch((e: unknown) => String(e) + JSON.stringify(errors.map(String)));
    expect(st1).toBe('failed');
    // HEAD worktree đã ở commit agent tạo: resume phải qua (không `head_moved`) vì lõi đã ghi commit đó vào `head_after`.
    const resumed = await call('command', 'session.resume', { sessionId });
    expect(resumed.error?.reason).toBeUndefined();
    expect(resumed).toMatchObject({ ok: true });
    const db = engine.services.db;
    const code = db.prepare("SELECT head_before AS b, head_after AS a FROM step_runs WHERE session_id = ? AND step_id = 'code'").get<{ b: string; a: string }>(sessionId);
    const ws = JSON.parse(db.prepare('SELECT workspace_json AS w FROM sessions WHERE id = ?').get<{ w: string }>(sessionId)?.w ?? '{}') as { path: string; baseSha: string };
    expect(code?.b).toBe(ws.baseSha);
    expect(code?.a).toBe(git(ws.path, 'rev-parse', 'HEAD'));
    expect(code?.a).not.toBe(ws.baseSha);
    expect(await waitState(call, sessionId, ['failed', 'succeeded'])).toBe('succeeded');
  }, 90_000);
});
