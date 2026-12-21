// T-06-30: provider-codex đăng ký trong engine-host (createProviders) — chat Codex trong project bằng fixture replay
// (lượt thật đã ghi: agent thử ghi file bằng shell, sandbox read-only từ chối). Không gọi mạng, không chạy codex.exe.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AgentEvent, AgentRunInput, AuditKeyring } from '@aidev/contracts';
import type { CodexFactory } from '@aidev/provider-codex';
import { afterEach, describe, expect, it } from 'vitest';
import { createProviders } from '../src/providers.ts';
import { defaultEngineGit, type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'providers', 'provider-codex', 'test', 'fixtures', 'write-probe.jsonl');
const fakeSecret = (...parts: string[]) => parts.join('_');
const SECRETS = ['GH_TOKEN', 'GITHUB_TOKEN', 'TYPESAFE_API_KEY', 'AWS_SECRET_ACCESS_KEY'];

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

/** Phát lại fixture (ThreadEvent) thay cho process Codex; ghi lại option SDK nhận được. */
function replayFactory() {
  const seen: { client?: Parameters<CodexFactory>[0]; thread?: Record<string, unknown> } = {};
  const factory: CodexFactory = (client) => {
    seen.client = client;
    const start = (thread?: Record<string, unknown>) => {
      seen.thread = thread;
      const cwd = String(thread?.['workingDirectory'] ?? '');
      const raw = fs.readFileSync(FIXTURE, 'utf8').replaceAll('<CWD>', JSON.stringify(cwd).slice(1, -1));
      const events = raw.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l) as never);
      return { runStreamed: () => Promise.resolve({ events: (async function* () { yield* events; })() }) };
    };
    return { startThread: start, resumeThread: (_id, o) => start(o) };
  };
  return { factory, seen };
}

/** `codex.exe` giả theo bố cục gói native (`<triple>/bin/codex.exe` + `<triple>/codex-path`) — không chạy. */
function vendor(): { exe: string; pathDir: string } {
  const root = path.join(tempHome('aidev vendor '), 'x86_64-pc-windows-msvc');
  fs.mkdirSync(path.join(root, 'bin'), { recursive: true });
  fs.mkdirSync(path.join(root, 'codex-path'));
  return { exe: path.join(root, 'bin', 'codex.exe'), pathDir: path.join(root, 'codex-path') };
}

function project(): string {
  const dir = path.join(tempHome('aidev repo '), 'web');
  fs.mkdirSync(dir, { recursive: true });
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd: dir });
  git('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(dir, 'a.txt'), '1\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'một');
  return dir;
}

async function boot(appEnv: Record<string, string>) {
  const { factory, seen } = replayFactory();
  const v = vendor();
  const providers = await createProviders({
    e2e: false, resourcesPath: '', isPackaged: false,
    codex: { codex: factory, env: appEnv, codexPathOverride: v.exe, catalog: () => Promise.resolve([{ slug: 'gpt-6-luna' }]) },
  });
  const errors: unknown[] = [];
  const home = tempHome();
  const g = defaultEngineGit(home, (e) => errors.push(e));
  if (!g) throw new Error('không có git');
  const engine = startEngine({ aidevHome: home, keyring: RING, dbFile: ':memory:', providers, git: g, onError: (e) => errors.push(e) });
  engines.push(engine);
  let seq = 0;
  const call = async (kind: 'query' | 'command', name: string, input: unknown) =>
    (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as { ok: boolean; output?: Record<string, unknown>; error?: unknown };
  return { engine, call, errors, seen, v, home, providers };
}

async function waitState(call: Awaited<ReturnType<typeof boot>>['call'], sessionId: string, states: string[]): Promise<string> {
  for (let i = 0; i < 1500; i++) {
    const st = ((await call('query', 'session.get', { sessionId })).output as { state?: string } | undefined)?.state;
    if (st && states.includes(st)) return st;
    await new Promise((res) => setTimeout(res, 20));
  }
  throw new Error('waitState: hết giờ');
}

const APP_ENV: Record<string, string> = {
  Path: 'C:\\Windows\\system32',
  USERPROFILE: 'C:\\Users\\dev',
  SystemRoot: 'C:\\Windows',
  OPENAI_API_KEY: fakeSecret('sk', 'x0'),
  GH_TOKEN: fakeSecret('ghp', 'x1'),
  GITHUB_TOKEN: fakeSecret('ghs', 'x2'),
  TYPESAFE_API_KEY: fakeSecret('ts', 'x3'),
  AWS_SECRET_ACCESS_KEY: fakeSecret('aws', 'x5'),
};

describe('engine-host — provider codex (T-06-30)', () => {
  it('AC-06-12: chat Codex trong project → trả lời được; ghi bằng shell bị sandbox read-only từ chối; costUsdEstimate trống; env sạch, codex-path đầu PATH', async () => {
    const repo = project();
    const { engine, call, errors, seen, v, home, providers } = await boot(APP_ENV);
    expect(providers.manifests().map((m) => m.id)).toEqual(['claude', 'codex']);
    expect(await call('command', 'settings.update', { agents: { roles: { assistant: { chain: [{ provider: 'codex', model: 'gpt-6-luna' }] } } } })).toMatchObject({ ok: true });
    const reg = await call('command', 'project.register', { path: repo });
    const projectId = (reg.output as { project: { id: string } }).project.id;
    // Codex `readScope: 'none'`: app mặc định `security.readScope: worktree` loại Codex (resolveAgent; cờ theo project là T-06-32).
    const denied = await call('command', 'session.create', { workflowId: 'chat', projectId, request: 'x' });
    expect(denied).toMatchObject({ ok: false, error: { reason: 'agent_unavailable', agentErrors: { assistant: [{ reason: 'read_scope' }] } } });
    expect(await call('command', 'settings.update', { security: { readScope: 'unrestricted' } })).toMatchObject({ ok: true });
    const created = await call('command', 'session.create', { workflowId: 'chat', projectId, request: 'Tạo probe.txt chứa hi' });
    expect(created).toMatchObject({ ok: true });
    const sessionId = (created.output as { session: { id: string } }).session.id;
    expect(await waitState(call, sessionId, ['waiting', 'failed', 'succeeded'])).toBe('waiting');
    expect(errors).toEqual([]);

    // Sandbox 2 lớp: option thread + config (không ghi đè được), cwd là project, không mạng.
    expect(seen.thread).toMatchObject({ sandboxMode: 'read-only', approvalPolicy: 'never', networkAccessEnabled: false, webSearchMode: 'disabled' });
    expect(fs.realpathSync.native(String(seen.thread?.['workingDirectory']))).toBe(fs.realpathSync.native(repo));
    expect(seen.client?.config).toMatchObject({ sandbox_mode: 'read-only', approval_policy: 'never' });
    expect(seen.client?.codexPathOverride).toBe(v.exe);
    const env = seen.client?.env ?? {};
    for (const k of SECRETS) expect(env, k).not.toHaveProperty(k);
    expect(Object.values(env).join('\n')).not.toMatch(/ghp_|ghs_|ts_x3|aws_x5/);
    expect(env['OPENAI_API_KEY']).toBe(APP_ENV['OPENAI_API_KEY']);
    expect(Object.keys(env).filter((k) => k.toUpperCase() === 'PATH')).toEqual(['Path']);
    expect(env['Path']?.split(path.delimiter)).toEqual([v.pathDir, 'C:\\Windows\\system32']);

    const turn = engine.services.db
      .prepare("SELECT t.provider AS p, t.input_tokens AS i, t.cost_usd_estimate AS c, t.transcript_path AS tp FROM agent_turns t JOIN step_runs r ON r.id = t.step_run_id WHERE r.session_id = ?")
      .get<{ p: string; i: number; c: number | null; tp: string }>(sessionId);
    expect(turn).toMatchObject({ p: 'codex', i: 20707, c: null });
    const transcript = fs.readFileSync(path.join(home, turn?.tp ?? ''), 'utf8');
    expect(transcript).toMatch(/"type":"tool_result"[^\n]*"ok":false/);
    expect(transcript).toContain('could not create');
    expect(fs.existsSync(path.join(repo, 'probe.txt'))).toBe(false);
  }, 30_000);

  it('02 §7.1: profile none qua registry engine → read-only trong thư mục trống riêng (không phải cwd), xoá sau lượt', async () => {
    const { seen, providers } = await boot(APP_ENV);
    const cwd = project();
    const input = { prompt: 'hi', cwd, model: 'gpt-6-luna', profile: 'none', limits: { maxTurns: 3, timeoutMin: 1 }, signal: new AbortController().signal } as unknown as AgentRunInput;
    const out: AgentEvent[] = [];
    for await (const e of providers.get('codex')?.run(input) ?? (async function* () {})()) out.push(e);
    expect(out.at(-1)).toMatchObject({ type: 'done' });
    const dir = String(seen.thread?.['workingDirectory']);
    expect(seen.thread).toMatchObject({ sandboxMode: 'read-only' });
    expect(path.basename(dir)).toMatch(/^aidev-codex-none-/);
    expect(fs.existsSync(dir)).toBe(false);
  });
});
