// Engine thật + git thật + remote bare cho test tạo session trên project (T-05-12, T-10-08).
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createDefaultGit, type GhClient, RepoMutex } from '@aidev/adapter-git';
import { createProcessRunner } from '@aidev/adapter-process';
import { type ApiError, type AuditKeyring, type SessionBase, type WorkflowPreview, type WorkflowTrustInfo, workflowTrustFiles, type WorkspacePin } from '@aidev/contracts';
import { createProviderRegistry, readSnapshot } from '@aidev/kernel';
import { createFakeProvider, fakeManifest, type FakeStep } from '@aidev/provider-fake';
import { afterEach, expect } from 'vitest';
import { echoScript, type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
export const DIR = '.aidev/workflows/';
const CHAIN = { chain: [{ provider: 'fake', model: 'fake-large' }] };
type Files = Record<string, string>;

/** Workflow một bước chỉ đọc; `prompt` = tên file prompt. */
export const flow = (id: string, title: string, o: { none?: boolean; prompt?: string; role?: string } = {}) => [
  'schema: aidev/workflow@1', `id: ${id}`, `title: ${title}`, `workspace: ${o.none ? 'none' : 'worktree'}`, 'steps:',
  `  - { id: s, uses: agent, with: { role: ${o.role ?? 'planner'}, profile: read-only, ${o.prompt ? `prompt_file: ${o.prompt}` : 'prompt: xem'} } }`, '',
].join('\n');
export const FIX: Files = { [`${DIR}fix.yaml`]: flow('fix', 'Bản 1', { prompt: 'p.md' }), [`${DIR}p.md`]: '\ufeffnội dung 1\r\n' };

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

export const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

export function put(root: string, files: Files): void {
  for (const [f, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), body);
  }
}
export function commit(root: string, files: Files): string {
  put(root, files);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'c');
  return git(root, 'rev-parse', 'HEAD');
}

export type Reply = { ok: boolean; output?: never; error?: ApiError };
/** Xen vào lệnh git của engine: chạy trước lệnh; ném = lệnh đó lỗi. */
type Hook = (args: readonly string[], signal?: Parameters<ReturnType<typeof createProcessRunner>['run']>[0]['signal']) => unknown;

interface Ctl {
  run?: Hook;
  /** Đồng hồ của phần gộp fetch 60 s: mỗi lần đồng đội đẩy thì tua đi, để session sau fetch lại. */
  skew: number;
  /** `gh` giả; vắng = máy không có `gh`. */
  gh?: GhClient | undefined;
  /** Mọi lệnh git engine đã chạy (bỏ phần `-c` chung), kể cả lệnh của workspace dùng chung. */
  ran?: string[];
}

export function engineGit(home: string, ctl: Ctl) {
  const mutex = new RepoMutex();
  const real = createProcessRunner();
  const runner: typeof real = {
    ...real,
    async run(req) {
      const args = req.args.slice(req.args.indexOf('core.useReplaceRefs=false') + 1);
      ctl.ran?.push(args.join(' '));
      await ctl.run?.(args, req.signal);
      return real.run(req);
    },
  };
  return { ...createDefaultGit({ runner, mutex, emptyHooksDir: path.join(home, 'hooks'), now: () => Date.now() + ctl.skew }), mutex };
}

type Script = (input: Parameters<typeof echoScript>[0]) => FakeStep[];

/** Workflow built-in thêm vào, và việc agent giả làm ở mỗi lượt (mặc định chỉ trả lời). */
interface AgentRun {
  workflows?: Files;
  script?: Script;
  /** Hãng giả thứ hai `du-phong`, cùng model. */
  second?: Script;
  /** Hãng giả `khong-pr`, chưa khai `prSource` như Codex hiện nay (01 §3.3). */
  withoutPr?: Script;
}

function start(home: string, on: boolean | undefined, hook: Ctl, errors: string[], { workflows = {}, script = echoScript, second, withoutPr }: AgentRun) {
  const onError = (e: unknown) => void errors.push(e instanceof Error ? e.message : String(e));
  const workflowsDir = path.join(home, 'wf');
  put(workflowsDir, { 'demo.yaml': flow('demo', 'Gốc'), 'xem.yaml': flow('xem', 'Gốc xem', { none: true }), 'chat.yaml': 'schema: aidev/workflow@1\nid: chat\ntitle: Chat\nsteps:\n  - { id: chat, uses: agent, loop: input, with: { role: assistant, profile: chat, prompt: x } }\n', ...workflows });
  const providers = createProviderRegistry();
  providers.register(createFakeProvider({ script }));
  if (second) providers.register(createFakeProvider({ id: 'du-phong', script: second }));
  if (withoutPr) {
    const { prSource: _, ...capabilities } = fakeManifest().capabilities;
    providers.register(createFakeProvider({ id: 'khong-pr', manifest: { capabilities }, script: withoutPr }));
  }
  const engine = startEngine({
    aidevHome: home, keyring: RING, providers, git: { ...engineGit(home, hook), gh: hook.gh ?? null }, workflowsDir, onError, ...(on === undefined ? {} : { projectInSessions: on }),
  });
  engines.push(engine);
  return engine;
}

/** `remote: false`: repo không có remote. `on`: cờ `projectInSessions` (mặc định để engine tự chọn, tức bật; false = tắt). `gh`: `gh` giả. */
export async function boot(files: Files = FIX, o: AgentRun & { remote?: false; on?: false; gh?: GhClient } = {}) {
  const root = tempHome('aidev ps ');
  const repo = path.join(root, 'dự án');
  fs.mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 'Dev');
  git(repo, 'config', 'user.email', 'dev@example.invalid');
  const first = commit(repo, { 'a.txt': '1', ...files });
  const bare = path.join(root, 'r.git');
  if (o.remote !== false) {
    git(root, 'init', '-q', '--bare', '-b', 'main', bare);
    git(repo, 'remote', 'add', 'origin', bare);
    git(repo, 'push', '-q', '-u', 'origin', 'main');
  }
  const errors: string[] = [];
  const hook: Ctl = { skew: 0, ran: [], gh: o.gh };
  /** Đồng đội đẩy commit lên branch của remote. */
  const push = (changed: Files, branch = 'main') => {
    const other = path.join(root, `b${randomBytes(3).toString('hex')}`);
    git(root, 'clone', '-q', bare, other);
    if (branch !== 'main') git(other, 'checkout', '-q', '-b', branch);
    const sha = commit(other, changed);
    git(other, 'push', '-q', 'origin', branch);
    hook.skew += 61_000;
    return sha;
  };
  const home = tempHome();
  let engine = start(home, o.on, hook, errors, o);
  let seq = 0;
  const send = (kind: 'query' | 'command', name: string, input: unknown) => engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never) as Promise<Reply>;
  const ok = async <T>(kind: 'query' | 'command', name: string, input: unknown): Promise<T> => {
    const r = await send(kind, name, input);
    if (!r.ok) throw new Error(`${name}: ${JSON.stringify(r.error)}`);
    return r.output as T;
  };
  await ok('command', 'settings.update', { agents: { roles: Object.fromEntries(['assistant', 'planner', ...(o.workflows ? ['implementer'] : [])].map((r) => [r, CHAIN])) } });
  const projectId = (await ok<{ project: { id: string } }>('command', 'project.register', { path: repo })).project.id;
  const db = () => engine.services.db;
  const rows = () => db().prepare("SELECT (SELECT COUNT(*) FROM sessions) AS s, (SELECT COUNT(*) FROM workflow_snapshots) AS w, (SELECT COUNT(*) FROM events WHERE type = 'session_created') AS e").get();
  const create = async (workflowId = 'fix', extra: object = {}) => (await ok<{ session: { id: string } }>('command', 'session.create', { workflowId, projectId, ...extra })).session.id;
  /** Bị chặn: trả lỗi, không có session, snapshot hay event nào mới. */
  const blocked = async (workflowId = 'fix', extra: object = {}, command = 'session.create') => {
    const n = rows();
    const r = await send('command', command, command === 'session.create' ? { workflowId, projectId, ...extra } : extra);
    expect(r.ok).toBe(false);
    expect(rows()).toEqual(n);
    return r.error;
  };
  const snapshot = (id: string) => {
    const r = db().prepare('SELECT workflow_snapshot AS h, workspace_pin_json AS p FROM sessions WHERE id = ?').get<{ h: string; p: string | null }>(id);
    const s = readSnapshot(db(), r?.h ?? '');
    return { source: s.source, title: s.workflow.title, prompts: { ...s.prompts }, agents: s.agents, base: r?.p ? (JSON.parse(r.p) as WorkspacePin).baseSha : null };
  };
  const trust = async (id = 'fix', at: { base?: SessionBase; forkFrom?: string } = {}) => {
    const info = await ok<WorkflowTrustInfo>('query', 'workflow.trustInfo', { projectId, id, ...at });
    await ok('command', 'workflow.trust', { projectId, id, configSha: info.configSha, files: workflowTrustFiles(info), ...at });
    return info;
  };
  const preview = (id = 'fix', extra: object = {}) => ok<WorkflowPreview>('query', 'workflow.preview', { id, projectId, params: {}, ...extra });
  /** `expectedWorkflow` của bản đang xem trước. */
  const seen = async (id = 'fix', extra: object = {}) => {
    const { workflow } = await preview(id, extra);
    return { ...extra, expectedWorkflow: { source: workflow?.source, hash: workflow?.hash } };
  };
  const restart = () => {
    engine.close();
    engine = start(home, o.on, hook, errors, o);
  };
  const cancel = (sessionId: string) => ok('command', 'session.cancel', { sessionId });
  /** Lỗi của phần chọn workflow (lượt chạy trong worktree không thuộc test này). */
  const workflowErrors = () => errors.filter((m) => m.includes('workflow '));
  return { home, repo, first, push, workflowErrors, errors, hook, projectId, send, ok, create, blocked, snapshot, trust, preview, seen, restart, cancel, state: (id: string) => db().prepare('SELECT state FROM sessions WHERE id = ?').get<{ state: string }>(id)?.state, engine: () => engine };
}

export const LOCAL: SessionBase = { kind: 'local', branch: 'main' };
