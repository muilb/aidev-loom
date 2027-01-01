// Khung kịch bản check / policy / nhật ký (T-08-10, T-08-11, T-13-12): engine thật, git thật, provider giả ghi file theo bước, check chạy lệnh thật qua
// `ProcessRunner` thật. `gh` giả; `remote` → repo có remote bare cục bộ.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AgentErrorCode, AgentEvent, AgentRunInput, ApiError, AuditKeyring, CheckStepOutput, DecisionProvider, ModelInfo, ProcessResult } from '@aidev/contracts';
import { createGitWorkspace, type GitClient } from '@aidev/adapter-git';
import { createProviderRegistry } from '@aidev/kernel';
import { createFakeProvider, FAKE_MODELS, type FakeStep } from '@aidev/provider-fake';
import { afterEach, expect } from 'vitest';
import { defaultEngineGit, type Engine, runningAgentStep, startEngine, type StationKeyPort } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const [FAKE_LARGE] = FAKE_MODELS as [(typeof FAKE_MODELS)[number]];
/** Reviewer: mục đầu trùng model với implementer nên bị bỏ, reviewer thứ nhất được `fake-b`, thứ hai được `fake-c`. */
const REVIEWERS = { chain: ['fake-large', 'fake-b', 'fake-c'].map((model) => ({ provider: 'fake', model })) };
const CHAIN = { chain: [{ provider: 'fake', model: 'fake-large' }] };
export const PR_URL = 'https://github.example/o/r/pull/8';
type Files = Record<string, string>;

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

export const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();

export function put(root: string, files: Files): void {
  for (const [f, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), body);
  }
}

export function commit(repo: string, files: Files): string {
  put(repo, files);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'c');
  return git(repo, 'rev-parse', 'HEAD');
}

/** `.aidev/checks.yaml` (JSON là YAML hợp lệ, giữ nguyên `\` và nháy của lệnh Windows). */
export const checksYaml = (checks: Record<string, object>, rest: object = {}): Files => ({
  '.aidev/checks.yaml': JSON.stringify({ schema: 'aidev/checks@1', checks, ...rest }),
});

/** Bước của workflow test: `agent` ghi file, `commit`, `check`, và mọi bước khác viết thẳng. */
export const agentStep = (id = 'code') => ({ id, uses: 'agent', with: { role: 'implementer', profile: 'workspace-write', prompt: 'sửa' } });
export const commitStep = (id = 'commit') => ({ id, uses: 'git.commit', with: { message: id } });
export const checkStep = (checks: string[], extra: object = {}) => ({ id: 'test', uses: 'check', with: { checks }, ...extra });
export const PR_STEP = { id: 'pr', uses: 'git.pr' };

const workflow = (id: string, steps: readonly object[], params?: object) => JSON.stringify({ schema: 'aidev/workflow@1', id, title: id, workspace: 'worktree', input: { request: 'required' }, ...(params ? { params } : {}), steps });

export interface Turn { step: string; attempt: number; prompt: string; cwd: string; model: string; /** Chỉ dẫn hệ thống app thêm cho lượt. */ system: string; /** Số ảnh đính kèm lượt nhận. */ images: number; /** Phiên SDK mà lượt tiếp tục. */ resume?: string | undefined; /** Nội dung cần giữ khi SDK nén (F06 R16). */ keep?: (() => Promise<string>) | undefined; /** Đúng đầu vào provider nhận. */ input: AgentRunInput }
/** Lượt agent: ghi file vào worktree. */
export type Agent = (t: Turn) => Files | undefined;

/**
 * `hang`: lượt đứng yên sau các lần gọi tool, tới khi bị dừng. `until`: lượt đứng chờ tới khi đúng rồi mới trả lời.
 * `fail`: lượt lỗi với mã này, không có câu trả lời. `died`: tiến trình AI đã mở phiên rồi mới chết.
 */
export interface Reply { text: string; until?: () => boolean; tools?: AgentEvent[]; structured?: unknown; hang?: boolean; fail?: AgentErrorCode; died?: boolean }

export interface ScenarioOptions {
  /** `root` = thư mục ngoài repo, nơi test đặt script và log. */
  files: (root: string) => Files;
  /** Vắng = workflow built-in của repo (`workflows/`). */
  workflows?: Record<string, readonly object[]>;
  /** `params` của mọi workflow ở trên. */
  params?: object;
  /** File prompt hay tiêu chí cạnh workflow. */
  prompts?: Files;
  agent: Agent;
  /** Lời agent (mặc định `xong`) và các lần gọi tool phát trước lời đó. */
  say?: (t: Turn) => Reply | undefined;
  remote?: boolean;
  /** Địa chỉ app đọc được cho `origin`; đẩy và lấy về vẫn tới remote trần trên máy. */
  originUrl?: string;
  decisionProvider?: DecisionProvider;
  /** Thêm một provider giả tên `claude` với các model này, cùng kịch bản. */
  claude?: ModelInfo[];
  /** Khoá trạm của bảng việc (F17). */
  stationKey?: StationKeyPort;
  /** DB trong file, để `reopen` mở lại được. */
  dbOnDisk?: boolean;
  /** Trả lời của `gh` cho lệnh này; `undefined` = như mặc định. */
  gh?: (args: readonly string[], stdin?: string) => string | undefined;
}

interface CheckRow { attempt: number; state: string; reason: string | null; out: CheckStepOutput | null }

const ok = (stdout: string): ProcessResult => ({ outcome: 'exited', exitCode: 0, stdout, stderr: '', truncated: false, durationMs: 1, treeKill: 'job-object' });

function turnEvents(input: AgentRunInput, { text, until, tools = [], structured, hang, fail, died }: Reply = { text: 'xong' }): FakeStep[] {
  if (hang) return [...tools.map((event): FakeStep => ({ kind: 'event', event })), { kind: 'hang' }];
  if (died) {
    return [{ type: 'provider_session' as const, sdkSessionId: 'phien-dut' }, { type: 'error' as const, code: 'internal' as const, message: 'giả: process exited with code 1', retryable: false, died: true as const }]
      .map((event): FakeStep => ({ kind: 'event', event }));
  }
  if (fail) return [{ kind: 'fail', code: fail, message: `giả: ${fail}` }];
  const events: AgentEvent[] = [
    ...tools,
    { type: 'text', text },
    { type: 'usage', scope: 'call', input: 10, output: 5, cacheRead: 0, cacheWrite: 0 },
    { type: 'done', sdkSessionId: input.resumeSessionId ?? 'fake-session', finalText: text, ...(structured === undefined ? {} : { structured }) },
  ];
  return [...(until ? [{ kind: 'until' as const, ready: until }] : []), ...events.map((event): FakeStep => ({ kind: 'event', event }))];
}

/** Git thật, riêng câu hỏi địa chỉ của `origin` (`remote get-url`, `config --get remote.origin.url`) trả `url`. */
const asksOrigin = (args: readonly string[]): boolean => args.includes('get-url') || (args.includes('--get') && args.includes('remote.origin.url'));
const withOrigin = (git: GitClient, url: string | undefined): GitClient => url === undefined ? git : {
  run: async (cwd, args, opts) => ({ ...(await git.run(cwd, args, opts)), ...(asksOrigin(args) ? { stdout: `${url}\n` } : {}) }),
  out: (cwd, args, opts) => (asksOrigin(args) ? Promise.resolve(url) : git.out(cwd, args, opts)),
};

function buildRepo(root: string, files: Files, remote: boolean): { repo: string; bare: string } {
  const repo = path.join(root, 'dự án');
  fs.mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 'Dev');
  git(repo, 'config', 'user.email', 'dev@example.invalid');
  commit(repo, { 'a.ts': 'export const a = 1;\n', ...files });
  const bare = path.join(root, 'remote.git');
  if (remote) {
    git(root, 'init', '-q', '--bare', '-b', 'main', bare);
    git(repo, 'remote', 'add', 'origin', bare);
    git(repo, 'push', '-q', '-u', 'origin', 'main');
  }
  return { repo, bare };
}

export async function scenario(o: ScenarioOptions) {
  const root = tempHome('aidev check ');
  const { repo, bare } = buildRepo(root, o.files(root), o.remote === true);
  const home = path.join(root, 'home');
  const wfDir = path.join(root, 'wf');
  put(wfDir, Object.fromEntries(Object.entries(o.workflows ?? {}).map(([id, steps]) => [`${id}.yaml`, workflow(id, steps, o.params)])));
  put(wfDir, o.prompts ?? {});
  const errors: string[] = [];
  const onError = (e: unknown) => void errors.push(e instanceof Error ? e.message : String(e));
  const turns: Turn[] = [];
  const ref: { engine?: Engine } = {};
  const providers = createProviderRegistry();
  const script = (input: AgentRunInput): FakeStep[] => {
    const at = ref.engine ? runningAgentStep(ref.engine.services.db, input.cwd) : null;
    const turn: Turn = { step: at?.stepId ?? '?', attempt: at?.attempt ?? 0, prompt: input.prompt, cwd: input.cwd, model: input.model, system: input.systemAppend ?? '', images: input.attachments?.length ?? 0, resume: input.resumeSessionId, keep: input.compactNote, input };
    turns.push(turn);
    put(input.cwd, o.agent(turn) ?? {});
    return turnEvents(input, o.say?.(turn));
  };
  const models = [...FAKE_MODELS, ...['fake-b', 'fake-c'].map((id) => ({ ...FAKE_LARGE, id, alias: id.slice(5), family: id }))];
  providers.register(createFakeProvider({ models, script }));
  if (o.claude) providers.register(createFakeProvider({ id: 'claude', models: o.claude, script }));
  fs.mkdirSync(home);
  const found = defaultEngineGit(home, onError);
  if (!found) throw new Error(`không có git: ${errors.join('; ')}`);
  const real = { ...found, git: withOrigin(found.git, o.originUrl) };
  const prCreates: (readonly string[])[] = [];
  const gh = { run(_cwd: string, args: readonly string[], opts?: { stdin?: string }) {
    const create = args[0] === 'pr' && args[1] === 'create';
    if (create) prCreates.push(args);
    return Promise.resolve(ok(o.gh?.(args, opts?.stdin) ?? (args[0] === 'api' ? 'dev-a\n' : create ? `${PR_URL}\n` : '')));
  } };
  // Bộ đọc PR nằm trong `workspace`: dựng lại với `gh` giả, nếu không nó gọi `gh` thật của máy.
  const workspace = createGitWorkspace({ git: real.git, mutex: real.mutex, gh });
  const boot = (): Engine => startEngine({
    aidevHome: home, keyring: RING, providers, ...(o.dbOnDisk ? {} : { dbFile: ':memory:' }), git: { ...real, gh, workspace }, onError,
    ...(o.workflows ? { workflowsDir: wfDir } : {}), ...(o.decisionProvider ? { decisionProvider: o.decisionProvider } : {}),
    ...(o.stationKey ? { stationKey: o.stationKey } : {}),
  });
  const engine = boot();
  ref.engine = engine;
  engines.push(engine);
  /** App đóng ngay, không chờ lượt đang chạy, rồi mở lại trên cùng dữ liệu; `call` sau đó đi vào engine mới. */
  const reopen = (id: string) => {
    ref.engine?.close();
    ref.engine = boot();
    engines.push(ref.engine);
    return view(ref.engine, errors, id);
  };

  let seq = 0;
  const send = (kind: 'query' | 'command', name: string, input: unknown) =>
    (ref.engine ?? engine).dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never) as Promise<{ ok: boolean; output?: never; error?: ApiError }>;
  const call = async <R = Record<string, unknown>>(kind: 'query' | 'command', name: string, input: unknown): Promise<R> => {
    const r = await send(kind, name, input);
    if (!r.ok) throw new Error(`${name}: ${JSON.stringify(r.error)}`);
    return r.output as R;
  };
  await call('command', 'settings.update', { agents: { roles: { planner: CHAIN, implementer: CHAIN, assistant: CHAIN, reviewer: REVIEWERS } } });
  const projectId = (await call<{ project: { id: string } }>('command', 'project.register', { path: repo })).project.id;
  /** Dev xem rồi tin cậy tập lệnh ở commit cấu hình hiện tại. */
  const trust = async () => {
    const { configSha, commandsHash } = await call<{ configSha: string; commandsHash: string }>('query', 'project.trustInfo', { projectId });
    await call('command', 'project.trust', { projectId, configSha, commandsHash });
  };
  await trust();
  const base = { kind: o.remote ? 'remote' : 'local', branch: 'main' };
  const input = (workflowId: string, extra: object = {}) => ({ workflowId, projectId, request: 'sửa a', base, ...extra });
  const create = async (workflowId: string, extra: object = {}) =>
    view(engine, errors, (await call<{ session: { id: string } }>('command', 'session.create', input(workflowId, extra))).session.id);
  const remoteRef = (branch: string) => git(root, 'ls-remote', bare, `refs/heads/${branch}`).split(/\s+/)[0] ?? '';
  return { root, repo, home, engine, view: (id: string) => view(engine, errors, id), db: engine.services.db, errors, turns, prCreates, projectId, reopen, send, call, trust, input, create, remoteRef };
}

/** Đọc một session: chờ dừng, step run, finding, event. */
function view(engine: Engine, errors: readonly string[], id: string) {
  const db = engine.services.db;
  const session = () => db.prepare('SELECT state, state_reason AS reason, resumable FROM sessions WHERE id = ?').get<{ state: string; reason: string | null; resumable: number }>(id);
  const pending = () => db.prepare("SELECT id, kind, payload_json AS p FROM approvals WHERE session_id = ? AND state = 'pending'").get<{ id: string; kind: string; p: string }>(id);
  /** Chờ session kết thúc hoặc chờ người; trả `state` hoặc `failed:<lý do>`. */
  const settled = async (timeout = 90_000): Promise<string> => {
    const stop = () => /succeeded|failed|cancelled/.test(session()?.state ?? '') || (session()?.state === 'waiting' && pending() !== undefined);
    await expect.poll(stop, { timeout, interval: 50, message: `session chưa dừng: ${errors.join('; ')}` }).toBe(true);
    const s = session();
    return s?.state === 'failed' ? `failed:${s.reason ?? ''}` : (s?.state ?? '');
  };
  const runs = (step: string): CheckRow[] => db.prepare('SELECT attempt, state, reason, output_json AS out FROM step_runs WHERE session_id = ? AND step_id = ? ORDER BY rowid')
    .all<{ attempt: number; state: string; reason: string | null; out: string | null }>(id, step).map((r) => ({ ...r, out: r.out === null ? null : JSON.parse(r.out) as CheckStepOutput }));
  const states = (step: string) => runs(step).map((r) => `${r.attempt}:${r.state}${r.reason ? `:${r.reason}` : ''}`);
  const events = (type: string) => db.prepare('SELECT payload_json AS p FROM events WHERE session_id = ? AND type = ? ORDER BY id').all<{ p: string }>(id, type).map((e) => JSON.parse(e.p) as Record<string, unknown>);
  const actors = (type: string) => db.prepare('SELECT actor FROM events WHERE session_id = ? AND type = ? ORDER BY id').all<{ actor: string }>(id, type).map((e) => e.actor);
  const findings = () => db.prepare('SELECT id, message, source, state, resolved_by AS by FROM findings WHERE session_id = ? ORDER BY message')
    .all<{ id: string; message: string; source: string; state: string; by: string | null }>(id);
  /** Finding đã đưa vào prompt của lần chạy `attempt` của bước `step` (`step_run_feedback`). */
  const feedback = (step: string, attempt: number) => db.prepare(
    `SELECT f.message AS m FROM step_run_feedback b JOIN findings f ON f.id = b.finding_id JOIN step_runs r ON r.id = b.step_run_id
      WHERE r.session_id = ? AND r.step_id = ? AND r.attempt = ? ORDER BY f.message`,
  ).all<{ m: string }>(id, step, attempt).map((r) => r.m);
  const workspace = () => JSON.parse(db.prepare('SELECT workspace_json AS w FROM sessions WHERE id = ?').get<{ w: string | null }>(id)?.w ?? '{}') as { path: string; branch: string };
  return { id, session, pending, settled, runs, states, events, actors, findings, feedback, workspace };
}
export type SessionView = ReturnType<typeof view>;

/** Đặt script Node ở ngoài repo; trả dòng lệnh chạy nó (mọi đối số trong nháy kép). */
export function tool(root: string, name: string, source: string): (...args: string[]) => string {
  put(path.join(root, 'tools'), { [`${name}.mjs`]: source });
  const file = path.join(root, 'tools', `${name}.mjs`);
  return (...args) => ['node', `"${file}"`, ...args.map((a) => `"${a}"`)].join(' ');
}

/** Log JSON mỗi dòng mà script của test ghi ra. */
export const readLog = <T>(file: string): T[] =>
  fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as T) : [];
