// T-04-28: chat đổi sang `codex` giữa chừng (F04 R3, R6; AC-04-07 phần engine) qua registry thật của engine-host
// (`createProviders`: provider-codex với fixture replay, provider giả làm agent đầu). Không gọi mạng, không chạy codex.exe.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AgentRunInput, AuditKeyring } from '@aidev/contracts';
import type { CodexFactory } from '@aidev/provider-codex';
import { afterEach, describe, expect, it } from 'vitest';
import { createProviders, echoScript } from '../src/providers.ts';
import { defaultEngineGit, type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'providers', 'provider-codex', 'test', 'fixtures', 'write-probe.jsonl');
/** thread id trong fixture (sự kiện `thread.started`). */
const THREAD = '01a258f2-98ac-78a1-934f-2887552a5a1b';
const FAKE = { provider: 'fake', model: 'fake-large' };

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

type CodexCall = { kind: 'start' | 'resume'; id?: string; model: unknown; prompt: string };

/** Phát lại fixture thay cho process Codex; ghi lại mỗi lần mở / tiếp thread và prompt của lượt. */
function replayFactory() {
  const calls: CodexCall[] = [];
  const factory: CodexFactory = () => {
    const thread = (kind: CodexCall['kind'], id: string | undefined, o?: Record<string, unknown>) => ({
      runStreamed: (prompt: unknown) => {
        calls.push({ kind, ...(id ? { id } : {}), model: o?.['model'], prompt: String(prompt) });
        const cwd = JSON.stringify(String(o?.['workingDirectory'] ?? '')).slice(1, -1);
        const events = fs.readFileSync(FIXTURE, 'utf8').replaceAll('<CWD>', cwd).split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l) as never);
        return Promise.resolve({ events: (async function* () { yield* events; })() });
      },
    });
    return { startThread: (o) => thread('start', undefined, o as Record<string, unknown>), resumeThread: (id, o) => thread('resume', id, o as Record<string, unknown>) };
  };
  return { factory, calls };
}

function repo(files: Record<string, string> = {}): string {
  const dir = path.join(tempHome('aidev repo '), 'web');
  fs.mkdirSync(dir, { recursive: true });
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd: dir });
  git('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(dir, 'a.txt'), '1\n');
  for (const [p, c] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true });
    fs.writeFileSync(path.join(dir, p), c);
  }
  git('add', '-A');
  git('commit', '-q', '-m', 'một');
  return dir;
}

type Res = { ok: boolean; output?: Record<string, unknown>; error?: Record<string, unknown> };

/** `loggedIn: false` → Codex không có khoá env, `CODEX_HOME` không có `auth.json` → `authStatus` = missing. */
async function boot(loggedIn = true) {
  const { factory, calls } = replayFactory();
  const fakeInputs: AgentRunInput[] = [];
  const codexHome = tempHome('aidev codex ');
  if (loggedIn) fs.writeFileSync(path.join(codexHome, 'auth.json'), '{}');
  const providers = await createProviders({
    e2e: true, resourcesPath: '', isPackaged: false,
    fakeScript: (input) => (fakeInputs.push(input), echoScript(input)),
    codex: {
      codex: factory, env: { CODEX_HOME: codexHome }, homeDir: codexHome, codexPathOverride: path.join(codexHome, 'codex.exe'),
      catalog: () => Promise.resolve([{ slug: 'gpt-6-luna' }, { slug: 'gpt-6-sol' }]),
    },
  });
  const errors: unknown[] = [];
  const home = tempHome();
  const g = defaultEngineGit(home, (e) => errors.push(e));
  if (!g) throw new Error('không có git');
  const engine = startEngine({ aidevHome: home, keyring: RING, dbFile: ':memory:', providers, git: g, onError: (e) => errors.push(e) });
  engines.push(engine);
  let seq = 0;
  const call = async (kind: 'query' | 'command', name: string, input: unknown) =>
    (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as Res;
  const waitWaiting = async (sessionId: string, turns: number) => {
    for (let i = 0; i < 1500; i++) {
      const done = engine.services.db
        .prepare("SELECT COUNT(*) AS n FROM agent_turns t JOIN step_runs r ON r.id = t.step_run_id WHERE r.session_id = ?")
        .get<{ n: number }>(sessionId)?.n ?? 0;
      const st = ((await call('query', 'session.get', { sessionId })).output as { state?: string } | undefined)?.state;
      if (st === 'failed') throw new Error('chat failed');
      if (done >= turns && st === 'waiting') return;
      await new Promise((res) => setTimeout(res, 20));
    }
    throw new Error('waitWaiting: hết giờ');
  };
  const events = (sessionId: string, type: string) =>
    engine.services.db.prepare('SELECT payload_json AS p FROM events WHERE session_id = ? AND type = ? ORDER BY id').all<{ p: string }>(sessionId, type).map((r) => JSON.parse(r.p) as Record<string, unknown>);
  const register = async (dir: string) => ((await call('command', 'project.register', { path: dir })).output as { project: { id: string } }).project.id;
  const chat = async (projectId: string, request: string) => {
    const created = await call('command', 'session.create', { workflowId: 'chat', projectId, request });
    expect(created).toMatchObject({ ok: true });
    const id = (created.output as { session: { id: string } }).session.id;
    await waitWaiting(id, 1);
    return id;
  };
  const setAgent = (sessionId: string, provider: string, model: string) => call('command', 'chat.setAgent', { sessionId, provider, model });
  const say = async (sessionId: string, text: string, turns: number) => {
    expect(await call('command', 'input.submit', { sessionId, text })).toMatchObject({ ok: true });
    await waitWaiting(sessionId, turns);
  };
  await call('command', 'settings.update', { agents: { roles: { assistant: { chain: [FAKE] } } } });
  return { engine, call, calls, fakeInputs, errors, events, register, chat, setAgent, say };
}

describe('engine-host — chat đổi sang Codex (T-04-28)', () => {
  it('AC-04-07: fake → codex mở thread mới kèm trích đoạn; đổi model Codex tiếp thread; codex → fake mở phiên mới', async () => {
    const e = await boot();
    expect(await e.call('command', 'settings.update', { security: { readScope: 'unrestricted' } })).toMatchObject({ ok: true });
    const projectId = await e.register(repo());
    const s = await e.chat(projectId, 'câu một');

    const changed = await e.setAgent(s, 'codex', 'gpt-6-luna');
    expect(changed).toMatchObject({ ok: true, output: { session: { agent: { provider: 'codex', model: 'gpt-6-luna' } } } });
    await e.say(s, 'câu hai', 2);
    // Không resume phiên của provider khác: thread Codex mới, prompt = trích đoạn ≤ 20 lượt (F04 R3) + câu mới.
    expect(e.calls).toEqual([expect.objectContaining({ kind: 'start', model: 'gpt-6-luna' })]);
    expect(e.calls[0]?.prompt).toMatch(/<user>câu một<\/user>\n<assistant agent="fake\/fake-large">[\s\S]*câu hai$/);
    expect(e.events(s, 'chat_agent_changed')).toEqual([{ from: FAKE, to: { provider: 'codex', model: 'gpt-6-luna' } }]);
    expect(e.events(s, 'chat_context_reset')).toEqual([expect.objectContaining({ reason: 'provider_changed' })]);

    // Codex đổi model → tiếp thread cũ (resumeThread đúng id, model mới), không reset ngữ cảnh.
    expect(await e.setAgent(s, 'codex', 'gpt-6-sol')).toMatchObject({ ok: true });
    await e.say(s, 'câu ba', 3);
    expect(e.calls[1]).toEqual({ kind: 'resume', id: THREAD, model: 'gpt-6-sol', prompt: 'câu ba' });
    expect(e.events(s, 'chat_context_reset')).toHaveLength(1);

    // Codex → agent khác: phiên mới, không mang thread id của Codex, prompt có trích đoạn gồm cả lượt Codex.
    expect(await e.setAgent(s, 'fake', 'fake-large')).toMatchObject({ ok: true });
    await e.say(s, 'câu bốn', 4);
    const last = e.fakeInputs.at(-1);
    expect(last).not.toHaveProperty('resumeSessionId');
    expect(last?.prompt).toMatch(/<user>câu ba<\/user>[\s\S]*câu bốn$/);
    expect(last?.prompt).toContain('could not create');
    // Mỗi câu trả lời ghi agent đã viết, nên agent mới không nhận câu của Codex là của mình (T-04-32).
    expect([...(last?.prompt ?? '').matchAll(/<assistant agent="([^"]*)">/g)].map((m) => m[1])).toEqual(['fake/fake-large', 'codex/gpt-6-luna', 'codex/gpt-6-sol']);
    expect(e.events(s, 'chat_agent_changed').map((p) => p['to'])).toEqual([
      { provider: 'codex', model: 'gpt-6-luna' }, { provider: 'codex', model: 'gpt-6-sol' }, FAKE,
    ]);
    expect(e.events(s, 'chat_context_reset').map((p) => p['reason'])).toEqual(['provider_changed', 'provider_changed']);

    // Codex lần nữa sau khi đã rời: thread mới (phiên hiện tại của chat là của provider giả), không resume thread cũ.
    expect(await e.setAgent(s, 'codex', 'gpt-6-luna')).toMatchObject({ ok: true });
    await e.say(s, 'câu năm', 5);
    expect(e.calls.map((c) => c.kind)).toEqual(['start', 'resume', 'start']);
    expect(e.errors).toEqual([]);
  }, 30_000);

  it('AC-04-07: Codex không dùng được → validation_failed kèm lý do (read_scope, team_restricted, not_logged_in); agent giữ nguyên', async () => {
    const e = await boot();
    const projectId = await e.register(repo());
    const s = await e.chat(projectId, 'a');
    const reason = async (sessionId: string) => {
      const r = await e.setAgent(sessionId, 'codex', 'gpt-6-luna');
      expect(r).toMatchObject({ ok: false, error: { code: 'validation_failed', reason: 'agent_unavailable' } });
      return JSON.stringify(r.error);
    };
    // App `security.readScope: worktree` (mặc định), project không bật provider không giới hạn đọc.
    expect(await reason(s)).toContain('"reason":"read_scope"');

    // Nhóm chỉ cho provider giả (`restrict.providers`), dù phạm vi đọc đã mở.
    expect(await e.call('command', 'settings.update', { security: { readScope: 'unrestricted' } })).toMatchObject({ ok: true });
    const team = await e.register(repo({ '.aidev/project.yaml': 'schema: aidev/project@1\nrestrict:\n  providers: [fake]\n' }));
    const t = await e.chat(team, 'b');
    expect(await reason(t)).toContain('"reason":"team_restricted"');

    for (const id of [s, t]) {
      expect(e.events(id, 'chat_agent_changed')).toEqual([]);
      expect(((await e.call('query', 'session.get', { sessionId: id })).output as { agent?: unknown }).agent).toEqual(FAKE);
    }

    // Chưa đăng nhập Codex.
    const off = await boot(false);
    expect(await off.call('command', 'settings.update', { security: { readScope: 'unrestricted' } })).toMatchObject({ ok: true });
    const u = await off.chat(await off.register(repo()), 'c');
    const r = await off.setAgent(u, 'codex', 'gpt-6-luna');
    expect(r).toMatchObject({ ok: false, error: { code: 'validation_failed', reason: 'agent_unavailable' } });
    expect(JSON.stringify(r.error)).toContain('"reason":"not_logged_in"');
    await off.say(u, 'd', 2);
    expect(off.calls).toEqual([]);
    expect(off.fakeInputs.at(-1)?.prompt).toBe('d');
  }, 30_000);
});
