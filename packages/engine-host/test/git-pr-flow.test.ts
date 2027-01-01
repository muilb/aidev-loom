// T-10-11: engine thật + git thật + remote bare cục bộ + `gh` giả + provider-fake — workflow `code → commit → test (check)
// → [policy lõi tự chèn] → pr`: PR đẩy đúng `checkedSha` của policy (INV-06, INV-08), remote ref == `pushedSha` (AC-10-03),
// base tiến + xung đột → event `base_conflict` + mục "Xung đột với base" trong body, PR vẫn tạo, worktree không đổi (AC-10-12),
// HEAD đổi sau policy → không push (AC-10-02), từ chối override policy → không PR (INV-08), không remote → `local` (AC-10-06).
// T-10-15 (cùng file, khối thứ hai): hook `pre-push` agent cài vào repo chính không chạy (AC-10-01), push tới `main`
// bị từ chối kể cả khi `workspace_json` bị sửa / gọi port trực tiếp (AC-10-07), hai session thật sửa cùng dòng `a.ts`,
// PR 1 merge → PR 2 có mục xung đột (AC-10-12), LFS `*.psd` → clone mới có nội dung thật (AC-10-17), đường dẫn
// khoảng trắng + Unicode + 8.3 + TEMP 8.3 (AC-10-05). T-10-31: lệnh tạo PR của project (`pr.create`) chạy chương trình giả thật (AC-10-24, 25, 26). T-03-07: Huỷ khi check đang chạy (AC-03-02, AC-08-07). Máy / runner không có `git lfs` hoặc tắt tên 8.3 → test đó skip.
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { GhClient } from '@aidev/adapter-git';
import type * as AdapterProcess from '@aidev/adapter-process';
import type { AgentEvent, AgentRunInput, AuditKeyring, ProcessResult } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { unzip } from '@aidev/kernel/testing';
import { createFakeProvider, type FakeStep } from '@aidev/provider-fake';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { killAll, waitDead } from '../../adapters/process/test/helpers.ts';
import type { Engine, EngineGit } from '../src/index.ts';
import { fixture, pushCommits } from './git-fixture.ts';
import { tempHome, worktreeStatus } from './helpers.ts';

/** Hạn của lệnh tạo PR trong test quá giờ; vắng = hạn thật (120 giây). */
const prLimit = vi.hoisted((): { ms?: number } => ({}));
vi.mock('@aidev/adapter-process', async (original) => {
  const real = await original<typeof AdapterProcess>();
  const runPrCommand: typeof real.runPrCommand = (runner, req) => real.runPrCommand(runner, { ...req, ...(prLimit.ms === undefined ? {} : { timeoutMs: prLimit.ms }) });
  return { ...real, runPrCommand };
});
const { defaultEngineGit, sessionGitPort, startEngine } = await import('../src/index.ts');

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const PR_URL = 'https://github.example/o/r/pull/9';
const FAKE_CHAIN = { chain: [{ provider: 'fake', model: 'fake-large' }] };
const engines: Engine[] = [];
/** Tiến trình test dựng ra; đáng lẽ engine đã dừng, test đỏ thì dọn ở đây. */
const leftovers: number[] = [];
afterEach(() => {
  delete prLimit.ms;
  vi.unstubAllEnvs();
  killAll(leftovers.splice(0));
  engines.splice(0).forEach((e) => e.close());
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();

const WORKFLOW = `schema: aidev/workflow@1
id: e2e-pr
title: E2E PR
workspace: worktree
input:
  request: required
steps:
  - id: code
    uses: agent
    with: { role: implementer, profile: workspace-write, prompt: "sửa" }
  - id: commit
    uses: git.commit
    with: { message: "{{session.title}}" }
  - id: test
    uses: check
    with: { checks: [unit] }
  - id: pr
    uses: git.pr
`;

interface ProjectOpts {
  /** `git lfs install --local` + `*.psd` thuộc LFS. */
  lfs?: boolean;
  /** Thư mục gốc (mặc định `tempHome('aidev pr ')`). */
  root?: string;
  /** Check `unit` chạy file này (`node long.mjs`, commit cùng project) thay cho `git --version`. */
  checkScript?: string;
  /** Khối `pr` của `.aidev/project.yaml` (một dòng). */
  pr?: string;
  /** URL app đọc được cho `origin` (đẩy và tải vẫn tới remote bare trên máy). */
  originUrl?: string;
  /** Gọi sau mỗi lần app đẩy branch. */
  onPush?: (repo: string, bare: string) => unknown;
  /** File `pr.mjs` commit cùng project, làm công cụ tạo PR giả. */
  prScript?: string;
  /** Tên khoá mà provider giả khai là của mình. */
  providerKeys?: string[];
  /** Workflow có bước `review` thay cho `check`, project chưa được tin cậy. */
  untrusted?: boolean;
}

/** Project (clone của remote bare khi `remote`) có `checks.yaml` với check `unit` chạy `git --version`. */
function project(remote: boolean, o: ProjectOpts = {}): { repo: string; bare: string | null; root: string } {
  const { root: own, originUrl: _url, untrusted: _untrusted, providerKeys: _keys, onPush: _onPush, ...content } = o;
  const build = (home: string): void => buildProject(home, remote, content);
  // Thư mục gốc do ca chọn (đường dẫn đặc biệt): dựng thẳng ở đó.
  const root = own ?? fixture('aidev pr ', [remote, content.lfs === true, content.checkScript ?? null, content.pr ?? null, content.prScript ?? null], build);
  if (own !== undefined) build(own);
  return { repo: path.join(root, 'dự án'), bare: remote ? path.join(root, 'remote.git') : null, root };
}

function buildProject(root: string, remote: boolean, o: Omit<ProjectOpts, 'root' | 'originUrl' | 'providerKeys'>): void {
  const repo = path.join(root, 'dự án');
  fs.mkdirSync(path.join(repo, '.aidev'), { recursive: true });
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 'Dev');
  git(repo, 'config', 'user.email', 'dev@example.invalid');
  if (o.checkScript) fs.writeFileSync(path.join(repo, 'long.mjs'), o.checkScript);
  fs.writeFileSync(path.join(repo, '.aidev', 'checks.yaml'), `schema: aidev/checks@1\nchecks:\n  unit: { run: "${o.checkScript ? 'node long.mjs' : 'git --version'}", timeout: 60 }\n`);
  if (o.prScript) fs.writeFileSync(path.join(repo, 'pr.mjs'), o.prScript);
  if (o.pr) fs.writeFileSync(path.join(repo, '.aidev', 'project.yaml'), `schema: aidev/project@1\npr: ${o.pr}\n`);
  fs.writeFileSync(path.join(repo, 'a.ts'), 'export const a = 1;\n');
  if (o.lfs) {
    git(repo, 'lfs', 'install', '--local');
    fs.writeFileSync(path.join(repo, '.gitattributes'), '*.psd filter=lfs diff=lfs merge=lfs -text\n');
  }
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'một');
  if (!remote) return;
  const bare = path.join(root, 'remote.git');
  git(root, 'init', '-q', '--bare', '-b', 'main', bare);
  git(repo, 'remote', 'add', 'origin', bare);
  git(repo, 'push', '-q', '-u', 'origin', 'main');
  git(repo, 'fetch', '-q', 'origin');
}

/** `gh` giả: login `dev-a`, chưa có label, `pr create` in link PR; ghi lại đối số + body (stdin). */
function fakeGh() {
  const calls: { args: readonly string[]; stdin?: string }[] = [];
  const ok = (stdout: string): ProcessResult => ({ outcome: 'exited', exitCode: 0, stdout, stderr: '', truncated: false, durationMs: 1, treeKill: 'job-object' });
  const gh: GhClient = {
    run(_cwd, args, opts = {}) {
      calls.push({ args, ...(opts.stdin !== undefined ? { stdin: opts.stdin } : {}) });
      if (args[0] === 'api') return Promise.resolve(ok('dev-a\n'));
      if (args[0] === 'pr' && args[1] === 'create') return Promise.resolve(ok(`${PR_URL}\n`));
      return Promise.resolve(ok(''));
    },
  };
  return { gh, calls };
}

const done = (input: AgentRunInput, text: string): FakeStep[] => {
  const events: AgentEvent[] = [
    { type: 'text', text },
    { type: 'usage', scope: 'call', input: 10, output: 5, cacheRead: 0, cacheWrite: 0 },
    { type: 'usage', scope: 'session_total', input: 10, output: 5, cacheRead: 0, cacheWrite: 0 },
    { type: 'done', sdkSessionId: input.resumeSessionId ?? 'fake-session', finalText: text, ...(input.outputSchema && { structured: { verdict: 'pass', findings: [] } }) },
  ];
  return events.map((event) => ({ kind: 'event', event }));
};

type Proj = { root: string; repo: string; bare: string | null };
/** Trả mảng `FakeStep` → phát trước kết quả của lượt (các lần gọi tool). */
type AgentFn = (cwd: string, p: Proj, db: Engine['services']['db']) => unknown;

interface BootOpts extends ProjectOpts {
  remote: boolean;
  /** `AIDEV_HOME` (mặc định `tempHome()`). */
  home?: string;
  /** Đường dẫn đăng ký project (mặc định `repo`), vd. dạng 8.3. */
  registerPath?: (repo: string) => string;
}

/** Git thật, riêng câu hỏi địa chỉ của `origin` trả `url` thay cho đường dẫn của remote bare. */
const withOrigin = (git: EngineGit['git'], url: string | undefined, bare: string | null, onPush?: () => unknown): EngineGit['git'] => url === undefined ? git : {
  async run(cwd, args, opts) {
    const r = await git.run(cwd, args, opts);
    if (args.includes('push')) onPush?.();
    return args.includes('get-url') ? { ...r, stdout: r.stdout.split(/\r?\n/).map((l) => (l === bare ? url : l)).join('\n') } : r;
  },
  out: (cwd, args, opts) => (args.slice(-3).join(' ') === 'remote get-url origin' ? Promise.resolve(url) : git.out(cwd, args, opts)),
};

/** Engine thật + project đã đăng ký + tin cậy; `start(agent)` tạo một session (agent chạy theo thứ tự `start`). */
async function bootEngine(o: BootOpts) {
  const p = project(o.remote, o);
  const errors: unknown[] = [];
  const home = o.home ?? tempHome();
  const real = defaultEngineGit(home, (e) => errors.push(e));
  if (!real) throw new Error('không có git');
  const fake = fakeGh();
  const wfDir = tempHome('aidev wf ');
  fs.writeFileSync(path.join(wfDir, 'e2e-pr.yaml'), o.untrusted ? WORKFLOW.replace('uses: check\n    with: { checks: [unit] }', 'uses: review\n    with: { diversity: none }') : WORKFLOW);
  const queue: AgentFn[] = [];
  const inputs: AgentRunInput[] = [];
  const providers = createProviderRegistry();
  let engine: Engine | null = null;
  const provider = createFakeProvider({ script(input) {
    inputs.push(input);
    const calls = queue.shift()?.(input.cwd, p, (engine as Engine).services.db);
    return [...(Array.isArray(calls) ? calls as FakeStep[] : []), ...done(input, 'xong')];
  } });
  const { manifest } = provider;
  providers.register({ ...provider, manifest: { ...manifest, auth: { ...manifest.auth, envKeys: [...manifest.auth.envKeys, ...(o.providerKeys ?? [])] } } });
  engine = startEngine({
    aidevHome: home, keyring: RING, dbFile: ':memory:', providers, git: { ...real, git: withOrigin(real.git, o.originUrl, p.bare, () => o.onPush?.(p.repo, p.bare ?? '')), gh: fake.gh }, workflowsDir: wfDir,
    onError: (e) => errors.push(e),
  });
  const eng = engine;
  engines.push(eng);
  let seq = 0;
  const call = async (kind: 'query' | 'command', name: string, input: unknown) =>
    (await eng.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as { ok: boolean; output?: unknown; error?: unknown };
  expect(await call('command', 'settings.update', { agents: { roles: { implementer: FAKE_CHAIN, reviewer: FAKE_CHAIN } } })).toMatchObject({ ok: true });
  const reg = (await call('command', 'project.register', { path: o.registerPath ? o.registerPath(p.repo) : p.repo })) as {
    ok: boolean; output: { project: { id: string }; trust: { configSha: string; commandsHash: string } }; error?: unknown;
  };
  expect(reg.error).toBeUndefined();
  const projectId = reg.output.project.id;
  const { configSha, commandsHash } = reg.output.trust;
  if (!o.untrusted) expect((await call('command', 'project.trust', { projectId, configSha, commandsHash })).error).toBeUndefined();
  const remoteRef = (branch: string) => (p.bare ? git(p.root, 'ls-remote', p.bare, `refs/heads/${branch}`).split(/\s+/)[0] ?? '' : '');
  /** `from`: tách từ session đó thay vì tạo mới. */
  const start = async (agent: AgentFn, request = 'sửa a', from?: string) => {
    queue.push(agent);
    const created = (await (from === undefined
      ? call('command', 'session.create', { workflowId: 'e2e-pr', projectId, request, base: { kind: o.remote ? 'remote' : 'local', branch: 'main' } })
      : call('command', 'session.fork', { sessionId: from, request }))) as { ok: boolean; output: { session: { id: string } }; error?: unknown };
    expect(created.error).toBeUndefined();
    const sessionId = created.output.session.id;
    // T-01-09, AC-01-13 (engine): node của session trong `session.tree` qua router (branch / prUrl cho menu Mở PR).
    const treeNode = async () => {
      const t = (await call('query', 'session.tree', {})) as { ok: boolean; output: { projects: { roots: { id: string; branch: string | null; prUrl: string | null }[] }[] } };
      expect(t.ok).toBe(true);
      const n = t.output.projects.flatMap((x) => x.roots).find((x) => x.id === sessionId);
      return n && { branch: n.branch, prUrl: n.prUrl };
    };
    return { ...p, call, remoteRef, treeNode, gh: fake.calls, real, home, inputs, errors, ...sessionView(eng, sessionId, errors) };
  };
  return { ...p, call, remoteRef, start, real, gh: fake.calls, db: eng.services.db };
}

async function boot(agent: AgentFn, o: BootOpts) {
  return (await bootEngine(o)).start(agent);
}

function sessionView(engine: Engine, sessionId: string, errors: unknown[]) {
  const db = engine.services.db;
  const state = () => db.prepare('SELECT state, state_reason AS reason FROM sessions WHERE id = ?').get<{ state: string; reason: string | null }>(sessionId);
  const waitState = async (states: string[]) => {
    for (let i = 0; i < 3000; i++) {
      const s = state();
      if (s && states.includes(s.state)) return s;
      await new Promise((res) => setTimeout(res, 20));
    }
    throw new Error(`hết giờ: ${JSON.stringify(state())} ${JSON.stringify(errors.map(String))}`);
  };
  const ws = () => JSON.parse(db.prepare('SELECT workspace_json AS w FROM sessions WHERE id = ?').get<{ w: string }>(sessionId)?.w ?? '{}') as { path: string; branch: string; gitDir: string; lfs?: boolean };
  const run = (stepId: string) =>
    db.prepare('SELECT state, reason, checked_sha AS sha, output_json AS out FROM step_runs WHERE session_id = ? AND step_id = ? ORDER BY rowid DESC LIMIT 1')
      .get<{ state: string; reason: string | null; sha: string | null; out: string | null }>(sessionId, stepId);
  const events = (type: string) =>
    db.prepare('SELECT payload_json AS p FROM events WHERE session_id = ? AND type = ? ORDER BY id').all<{ p: string }>(sessionId, type).map((r) => JSON.parse(r.p) as Record<string, unknown>);
  return { db, waitState, ws, run, events, sessionId };
}

/** Đường dẫn dạng 8.3 (`%~sI`) của `dir`; ổ đĩa tắt tên 8.3 → trả nguyên (không có `~`). */
const shortPath = (dir: string): string =>
  spawnSync(process.env.ComSpec ?? 'cmd.exe', ['/d', '/c', 'for %I in (.) do @echo %~sI'], { cwd: dir, encoding: 'utf8' }).stdout.trim();

const hasLfs = (() => {
  try {
    return git(process.cwd(), 'lfs', 'version') !== '';
  } catch {
    return false;
  }
})();

/** "PR 1 đã merge vào base": `main` của remote có thêm commit sửa cùng dòng `a.ts`. */
const mergeOther = (bare: string): void => void pushCommits(bare, [{ 'a.ts': 'export const a = 3;\n' }]);

describe('engine-host — git.pr sau commit → check → policy (T-10-11, F10 R5–R6)', () => {
  it('T-06-52, INV-06: lệnh remote của agent bị chặn; bước pr của workflow vẫn đẩy nhánh và mở PR như thường', async () => {
    const commands = [['Bash', 'git push origin HEAD:main'], ['PowerShell', 'git push origin HEAD'], ['Bash', 'gh pr create --fill']] as const;
    const s = await boot((cwd) => {
      fs.writeFileSync(path.join(cwd, 'a.ts'), 'export const a = 2;\n');
      return commands.map(([name, command], i): FakeStep => ({ kind: 'event', event: { type: 'tool_call', id: `t${i}`, name, input: { command } } }));
    }, { remote: true });
    const before = s.remoteRef('main');
    expect(await s.waitState(['succeeded', 'failed', 'waiting'])).toMatchObject({ state: 'succeeded' });
    expect(s.events('tool_blocked')).toEqual(commands.map(([tool]) => expect.objectContaining({ tool, rule: 'shell' })));
    const head = git(s.ws().path, 'rev-parse', 'HEAD');
    expect(s.events('pushed')).toHaveLength(1);
    expect(s.remoteRef(s.ws().branch)).toBe(head);
    expect(s.remoteRef('main')).toBe(before);
    expect(s.gh.filter((c) => c.args[0] === 'pr' && c.args[1] === 'create')).toHaveLength(1);
  }, 60_000);

  it('AC-10-03, AC-10-12 (engine), INV-06, INV-08: PR đẩy đúng checkedSha của policy; base tiến + xung đột → base_conflict + mục trong body, PR vẫn tạo', async () => {
    const s = await boot((cwd, p) => {
      fs.writeFileSync(path.join(cwd, 'a.ts'), 'export const a = 2;\n');
      mergeOther(p.bare ?? '');
    }, { remote: true });
    expect(await s.waitState(['succeeded', 'failed', 'waiting'])).toMatchObject({ state: 'succeeded' });
    const head = git(s.ws().path, 'rev-parse', 'HEAD');
    // INV-08: `checkedSha` lấy từ bước policy lõi chèn ngay trước pr; INV-06: push đúng sha đó.
    expect(s.run('policy')).toMatchObject({ state: 'passed', sha: head });
    const pr = s.run('pr');
    expect(pr?.state).toBe('passed');
    expect(JSON.parse(pr?.out ?? '{}')).toEqual({ kind: 'pr', url: PR_URL, via: 'gh', bodyBlockHash: expect.stringMatching(/^[0-9a-f]{64}$/), pushedSha: head, baseStatus: { aheadBy: 1, conflicts: ['a.ts'] } });
    // AC-10-03: remote ref == pushedSha.
    expect(s.remoteRef(s.ws().branch)).toBe(head);
    // AC-10-12: event base_conflict, body PR có mục xung đột; worktree không đổi (không merge / rebase).
    expect(s.events('base_conflict')).toEqual([{ aheadBy: 1, files: ['a.ts'] }]);
    expect(s.events('pushed')).toMatchObject([{ branch: s.ws().branch, sha: head }]);
    expect(s.events('pr_created')).toMatchObject([{ kind: 'pr', url: PR_URL, baseBranch: 'main' }]);
    const create = s.gh.find((c) => c.args[0] === 'pr' && c.args[1] === 'create');
    expect(create?.stdin).toContain('## Xung đột với base');
    expect(create?.stdin).toContain('`a.ts`');
    expect(fs.readFileSync(path.join(s.ws().path, 'a.ts'), 'utf8')).toBe('export const a = 2;\n');
    expect(worktreeStatus(s.ws().path)).toBe('');
    // T-01-09, AC-01-13 (engine): cây mang branch của worktree và URL PR `https://` từ output git.pr.
    expect(await s.treeNode()).toEqual({ branch: s.ws().branch, prUrl: PR_URL });
    // T-03-08, AC-03-14 (engine): `session.get` qua router thật mang cùng branch / PR, base đã tiến + file xung đột.
    expect(await s.call('query', 'session.get', { sessionId: s.sessionId })).toMatchObject({
      ok: true,
      output: {
        git: {
          branch: s.ws().branch, baseBranch: 'main', baseRef: 'origin/main', stale: false, prUrl: PR_URL, pushedSha: head,
          baseStatus: { aheadBy: 1, conflicts: ['a.ts'], moreConflicts: 0 },
        },
      },
    });
  }, 120_000);

  it('AC-10-02, INV-06: HEAD đổi sau khi policy chờ override (commit ngoài) → override xong, git.pr failed: workspace_error, không push', async () => {
    const s = await boot((cwd) => fs.writeFileSync(path.join(cwd, 'tool.cmd'), '@exit /b 0\n'), { remote: true });
    expect(await s.waitState(['succeeded', 'failed', 'waiting'])).toMatchObject({ state: 'waiting' });
    // Commit mới trong worktree sau khi đã kiểm.
    fs.writeFileSync(path.join(s.ws().path, 'b.ts'), 'x\n');
    git(s.ws().path, 'add', '-A');
    git(s.ws().path, 'commit', '-q', '-m', 'chưa kiểm');
    const card = s.db.prepare("SELECT id FROM approvals WHERE session_id = ? AND kind = 'policy_override'").get<{ id: string }>(s.sessionId);
    expect(await s.call('command', 'approval.decide', { approvalId: card?.id, decision: 'override', comment: 'chấp nhận tool.cmd' })).toMatchObject({ ok: true });
    expect(await s.waitState(['succeeded', 'failed'])).toMatchObject({ state: 'failed' });
    expect(s.run('pr')).toMatchObject({ state: 'failed', reason: 'workspace_error' });
    // Lõi không lưu message của bước: lý do head_mismatch thấy qua checkedSha của policy (đã override) khác HEAD.
    const policy = s.run('policy');
    expect(policy?.state).toBe('passed');
    expect(policy?.sha).toMatch(/^[0-9a-f]{40}$/);
    expect(policy?.sha).not.toBe(git(s.ws().path, 'rev-parse', 'HEAD'));
    expect(s.remoteRef(s.ws().branch)).toBe('');
    expect(s.events('pushed')).toEqual([]);
    expect(s.events('pr_created')).toEqual([]);
  }, 120_000);

  it('INV-08 (phần PR): từ chối override policy → session failed, bước pr không chạy, không push / PR', async () => {
    const s = await boot((cwd) => fs.writeFileSync(path.join(cwd, 'tool.cmd'), '@exit /b 0\n'), { remote: true });
    expect(await s.waitState(['succeeded', 'failed', 'waiting'])).toMatchObject({ state: 'waiting' });
    const card = s.db.prepare("SELECT id FROM approvals WHERE session_id = ? AND kind = 'policy_override'").get<{ id: string }>(s.sessionId);
    expect(await s.call('command', 'approval.decide', { approvalId: card?.id, decision: 'reject', comment: 'không nhận' })).toMatchObject({ ok: true });
    expect(await s.waitState(['succeeded', 'failed'])).toMatchObject({ state: 'failed' });
    expect(s.run('pr')).toBeUndefined();
    expect(s.remoteRef(s.ws().branch)).toBe('');
    expect(s.events('pr_created')).toEqual([]);
  }, 120_000);

  it('INV-08: kho git đọc ra base khác với `baseSha` lúc policy chạy → policy failed: workspace_error, không coi là không có thay đổi, không push', async () => {
    // Kho đổi trong bước check: agent và commit đã xong.
    const checkScript = `import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
const git = (...a) => execFileSync('git', a);
const oid = git('rev-parse', 'HEAD~1^{tree}').toString().trim();
const body = git('cat-file', 'tree', 'HEAD^{tree}');
const file = path.join(path.resolve(git('rev-parse', '--git-common-dir').toString().trim()), 'objects', oid.slice(0, 2), oid.slice(2));
fs.chmodSync(file, 0o600);
fs.rmSync(file);
fs.writeFileSync(file, zlib.deflateSync(Buffer.concat([Buffer.from('tree ' + body.length + '\\0'), body])));
`;
    const s = await boot((cwd) => fs.writeFileSync(path.join(cwd, '.npmrc'), 'x=1\n'), { remote: true, checkScript });
    expect(await s.waitState(['succeeded', 'failed', 'waiting'])).toMatchObject({ state: 'failed' });
    expect(s.run('test')).toMatchObject({ state: 'passed' });
    expect(s.run('policy')).toMatchObject({ state: 'failed', reason: 'workspace_error' });
    expect([s.run('pr'), s.remoteRef(s.ws().branch), s.events('pushed')]).toEqual([undefined, '', []]);
  }, 120_000);

  it('AC-10-23, INV-04: `pr.host` lấy từ snapshot (agent sửa project.yaml không đổi) → không gọi gh, session.prContent trả tiêu đề và nội dung đã dựng', async () => {
    const s = await boot((cwd) => {
      fs.writeFileSync(path.join(cwd, 'a.ts'), 'export const a = 2;\n');
      fs.writeFileSync(path.join(cwd, '.aidev', 'project.yaml'), 'schema: aidev/project@1\npr: { host: github }\n');
    }, { remote: true, pr: '{ host: gitlab }' });
    // Sửa `.aidev/` thì policy dừng chờ người duyệt.
    expect(await s.waitState(['succeeded', 'failed', 'waiting'])).toMatchObject({ state: 'waiting' });
    const card = s.db.prepare("SELECT id FROM approvals WHERE session_id = ? AND kind = 'policy_override'").get<{ id: string }>(s.sessionId);
    expect(await s.call('command', 'approval.decide', { approvalId: card?.id, decision: 'override', comment: 'chấp nhận sửa cấu hình' })).toMatchObject({ ok: true });
    expect(await s.waitState(['succeeded', 'failed'])).toMatchObject({ state: 'succeeded' });
    expect(s.gh.some((c) => c.args[0] === 'pr')).toBe(false);
    expect(s.events('pr_created')).toEqual([{ kind: 'compare', via: 'link', branch: s.ws().branch, baseBranch: 'main' }]);
    const content = await s.call('query', 'session.prContent', { sessionId: s.sessionId });
    expect(content).toMatchObject({ ok: true, output: { title: 'sửa a', body: expect.stringContaining('Nguồn gốc (aidev)') } });
  }, 60_000);

  /** Khối `pr` của file mẫu trong tài liệu, riêng `glab mr create` thay bằng chương trình giả. */
  const SAMPLE = (parse(fs.readFileSync(new URL('../../../docs/mau/project-gitlab.yaml', import.meta.url), 'utf8')) as { pr: { host: string; create: string[] } }).pr;
  const prBlock = (script: string): string => JSON.stringify({ ...SAMPLE, create: ['node', script, ...SAMPLE.create.slice(3)] });
  const MR_URL = 'https://git.example.test/team/app/-/merge_requests/12';
  const COMMAND: BootOpts = {
    remote: true, originUrl: 'git@git.example.test:team/app.git', pr: prBlock('pr.mjs'),
    prScript: `import fs from 'node:fs';
const args = process.argv.slice(2);
const file = args.find((a) => a.startsWith('--description-file=')).slice(19);
fs.writeFileSync('pr-log.json', JSON.stringify({ args, file, body: fs.readFileSync(file, 'utf8'), left: fs.existsSync('rac/x') }));
console.log('đang tạo');
console.log('${MR_URL}');
`,
  };

  it('AC-10-24, INV-21: `pr.create` (theo file mẫu của tài liệu) đã tin cậy → chạy trong worktree đã làm sạch, đủ đối số, body ở file tạm đã xoá; không gọi gh', async () => {
    const title = 'a" & echo x %PATH% !y! \'nháy\' ^ | > $& {body_file} 日本語 \\';
    const s = await (await bootEngine(COMMAND)).start((cwd) => {
      write(cwd, '.gitignore', 'rac/\n');
      write(cwd, 'rac/x', 'agent để lại');
    }, title);
    expect(await s.waitState(SUCCEEDED_OR_END)).toMatchObject({ state: 'succeeded' });
    expect(JSON.parse(s.run('pr')?.out ?? '{}')).toMatchObject({ kind: 'pr', url: MR_URL, via: 'command', pushedSha: git(s.ws().path, 'rev-parse', 'HEAD') });
    expect(s.events('pr_created')).toEqual([{ kind: 'pr', url: MR_URL, via: 'command', branch: s.ws().branch, baseBranch: 'main' }]);
    const log = JSON.parse(fs.readFileSync(path.join(s.ws().path, 'pr-log.json'), 'utf8')) as { args: string[]; file: string; body: string; left: boolean };
    expect(log.args).toEqual([`--source-branch=${s.ws().branch}`, '--target-branch=main', `--title=${title}`, `--description-file=${log.file}`, '--push=false', '--yes']);
    expect(log.body).toContain('Nguồn gốc (aidev)');
    expect(log.left).toBe(false);
    expect(fs.existsSync(log.file)).toBe(false);
    expect(s.gh.some((c) => c.args[0] === 'pr')).toBe(false);
  }, 60_000);

  it.each<[string, Partial<BootOpts>, string]>([
    ['lệnh exit 1', { prScript: 'process.exit(1);\n' }, 'command_failed'],
    ['lệnh không in link', { prScript: "console.log('xong');\n" }, 'command_no_url'],
    ['project chưa tin cậy, workflow không có `check`', { untrusted: true }, 'untrusted_command'],
  ])('AC-10-25, AC-10-26, INV-21: %s → bước vẫn đạt, branch đã đẩy, link kèm lý do', async (_name, over, fallbackReason) => {
    const s = await boot((cwd) => write(cwd, 'a.ts', 'export const a = 2;\n'), { ...COMMAND, ...over });
    expect(await s.waitState(SUCCEEDED_OR_END)).toMatchObject({ state: 'succeeded' });
    const pushedSha = git(s.ws().path, 'rev-parse', 'HEAD');
    expect(JSON.parse(s.run('pr')?.out ?? '{}')).toMatchObject({ kind: 'compare', fallbackReason, pushedSha, url: expect.stringContaining('https://git.example.test/team/app/-/merge_requests/new?') });
    expect(s.remoteRef(s.ws().branch)).toBe(pushedSha);
    expect(fs.existsSync(path.join(s.ws().path, 'pr-log.json'))).toBe(false);
    expect(s.gh.some((c) => c.args[0] === 'pr')).toBe(false);
  }, 60_000);

  it('AC-10-25, INV-12: lệnh exit 1 → giữ phần cuối stderr để người dùng đọc, khoá trong đó đã che', async () => {
    const key = `ghp_${'a1'.repeat(20)}`;
    const s = await boot((cwd) => write(cwd, 'a.ts', 'export const a = 2;\n'), { ...COMMAND, prScript: `console.error('thiếu quyền: ' + ${JSON.stringify(key)});\nprocess.exit(1);\n` });
    expect(await s.waitState(SUCCEEDED_OR_END)).toMatchObject({ state: 'succeeded' });
    const out = s.run('pr')?.out ?? '{}';
    expect(JSON.parse(out)).toMatchObject({ kind: 'compare', fallbackReason: 'command_failed', commandStderrTail: expect.stringContaining('thiếu quyền') });
    expect(out).not.toContain('a1a1');
  }, 60_000);

  /** `pr.env` (T-10-52): project khai `name`; chương trình giả và check ghi lại biến mình thấy, rồi in giá trị ra mọi chỗ. */
  const ENV_NAME = 'T1052_TOKEN';
  const ENV_VALUE = 'khoá/riêng+1052';
  const withEnv = (script: string, env: string[] = [ENV_NAME]): BootOpts => ({
    ...COMMAND, pr: JSON.stringify({ ...SAMPLE, create: ['node', 'pr.mjs', ...SAMPLE.create.slice(3)], env }), prScript: script,
  });
  /** Chương trình ghi lại biến mình thấy ra `<dir>/<who>.json`: nơi lệnh chạy bị xoá khi xong. */
  const seeEnv = (dir: string, who: string): string => `import fs from 'node:fs';\nfs.writeFileSync(${JSON.stringify(path.join(dir, `${who}.json`))}, JSON.stringify(process.env.${ENV_NAME} ?? null));\n`;
  const seen = (dir: string, who: string): unknown => JSON.parse(fs.readFileSync(path.join(dir, `${who}.json`), 'utf8'));

  it('AC-10-64: lệnh đã tin cậy nhận đúng giá trị của máy; check và agent cùng session không nhận', async () => {
    vi.stubEnv(ENV_NAME, ENV_VALUE);
    const out = tempHome('aidev env ');
    const s = await boot((cwd) => write(cwd, 'a.ts', 'export const a = 2;\n'), { ...withEnv(`${seeEnv(out, 'pr')}console.log('${MR_URL}');\n`), checkScript: seeEnv(out, 'check') });
    expect(await s.waitState(SUCCEEDED_OR_END)).toMatchObject({ state: 'succeeded' });
    expect([seen(out, 'pr'), seen(out, 'check')]).toEqual([ENV_VALUE, null]);
    expect(JSON.stringify(s.inputs)).not.toContain(ENV_VALUE);
    expect(s.inputs.length).toBeGreaterThan(0);
  }, 60_000);

  it('AC-10-64, INV-21: project chưa tin cậy → lệnh không chạy nên không nhận biến', async () => {
    vi.stubEnv(ENV_NAME, ENV_VALUE);
    const out = tempHome('aidev env ');
    const s = await boot((cwd) => write(cwd, 'a.ts', 'export const a = 2;\n'), { ...withEnv(seeEnv(out, 'pr')), untrusted: true });
    expect(await s.waitState(SUCCEEDED_OR_END)).toMatchObject({ state: 'succeeded' });
    expect(JSON.parse(s.run('pr')?.out ?? '{}')).toMatchObject({ kind: 'compare', fallbackReason: 'untrusted_command' });
    expect(fs.readdirSync(out)).toEqual([]);
  }, 60_000);

  it('AC-10-67: khoá mà provider đang dùng khai → lệnh không nhận dù project có ghi tên, và được nêu là thiếu', async () => {
    vi.stubEnv(ENV_NAME, ENV_VALUE);
    const out = tempHome('aidev env ');
    const s = await boot((cwd) => write(cwd, 'a.ts', 'export const a = 2;\n'), { ...withEnv(`${seeEnv(out, 'pr')}process.exitCode = 1;\n`), providerKeys: [ENV_NAME] });
    expect(await s.waitState(SUCCEEDED_OR_END)).toMatchObject({ state: 'succeeded' });
    expect(seen(out, 'pr')).toBeNull();
    expect(JSON.parse(s.run('pr')?.out ?? '{}')).toMatchObject({ fallbackReason: 'command_failed', missingEnv: [ENV_NAME] });
  }, 60_000);

  it('AC-10-68: máy chưa có biến → lệnh vẫn chạy; lệnh lỗi thì kết quả và event nêu tên biến thiếu', async () => {
    const out = tempHome('aidev env ');
    const s = await boot((cwd) => write(cwd, 'a.ts', 'export const a = 2;\n'), withEnv(`${seeEnv(out, 'pr')}process.exitCode = 1;\n`));
    expect(await s.waitState(SUCCEEDED_OR_END)).toMatchObject({ state: 'succeeded' });
    expect(seen(out, 'pr')).toBeNull();
    expect(JSON.parse(s.run('pr')?.out ?? '{}')).toMatchObject({ kind: 'compare', fallbackReason: 'command_failed', missingEnv: [ENV_NAME] });
    expect(s.events('pr_created')).toMatchObject([{ fallbackReason: 'command_failed', missingEnv: [ENV_NAME] }]);
  }, 60_000);

  /** Công cụ giả đọc repo như `glab`, chạy cả lệnh git có ghi ref, rồi ghi `who` và những gì thấy vào `<out>/log.jsonl`. */
  const tool = (out: string, who: string): string => `import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).trim();
git('update-ref', 'refs/tags/thu', 'HEAD');
const log = { who: '${who}', cwd: process.cwd(), origin: git('remote', 'get-url', 'origin'), branch: git('symbolic-ref', '--short', 'HEAD'), head: git('rev-parse', 'HEAD'), files: fs.readdirSync('.').sort(), got: process.env.${ENV_NAME} === ${JSON.stringify(ENV_VALUE)} };
fs.appendFileSync(${JSON.stringify(path.join(out, 'log.jsonl'))}, JSON.stringify(log) + '\\n');
console.log('${MR_URL}');
`;

  it('AC-10-69, INV-21: script đổi trong session, repo có hook riêng → lệnh có `pr.env` chạy bản ở commit gốc, trong kho riêng; session tách ra từ đó cũng vậy; xong thì xoá', async () => {
    vi.stubEnv(ENV_NAME, ENV_VALUE);
    const out = tempHome('aidev env ');
    const agent: AgentFn = (cwd, p) => {
      write(cwd, 'pr.mjs', tool(out, 'agent'));
      write(cwd, '.gitignore', '.env\n');
      write(cwd, '.env', 'x');
      const hook = path.join(p.repo, '.git', 'hooks', 'reference-transaction');
      fs.writeFileSync(hook, `#!/bin/sh\necho hook >> "${path.join(out, 'hook.txt').replaceAll('\\', '/')}"\n`);
      fs.chmodSync(hook, 0o755);
    };
    const e = await bootEngine(withEnv(tool(out, 'nhóm')));
    const base = git(e.repo, 'rev-parse', 'HEAD');
    const first = await e.start(agent);
    expect(await first.waitState(SUCCEEDED_OR_END)).toMatchObject({ state: 'succeeded' });
    const second = await e.start((cwd) => write(cwd, 'b.ts', 'export const b = 1;\n'), 'làm tiếp', first.sessionId);
    expect(await second.waitState(SUCCEEDED_OR_END)).toMatchObject({ state: 'succeeded' });
    for (const s of [first, second]) {
      expect(JSON.parse(s.run('pr')?.out ?? '{}')).toMatchObject({ kind: 'pr', url: MR_URL, via: 'command' });
      expect(fs.readFileSync(path.join(s.ws().path, 'pr.mjs'), 'utf8')).toContain("who: 'agent'");
    }
    const logs = fs.readFileSync(path.join(out, 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { cwd: string });
    const same = { who: 'nhóm', origin: COMMAND.originUrl, head: base, files: ['.aidev', '.git', 'a.ts', 'pr.mjs'], got: true };
    expect(logs).toMatchObject([{ ...same, branch: first.ws().branch }, { ...same, branch: second.ws().branch }]);
    for (const { cwd } of logs) expect(fs.existsSync(cwd)).toBe(false);
    expect(fs.existsSync(path.join(out, 'hook.txt'))).toBe(false);
  }, 120_000);

  it('AC-10-71: địa chỉ `origin` đổi sau khi đẩy → lệnh có `pr.env` không chạy, link kèm lý do; session tách ra từ đó không đẩy gì (F10 R5)', async () => {
    vi.stubEnv(ENV_NAME, ENV_VALUE);
    const out = tempHome('aidev env ');
    // Đổi lúc app đẩy branch: sau bước check, trước lệnh tạo PR.
    const e = await bootEngine({ ...withEnv(tool(out, 'nhóm')), onPush: (repo, bare) => git(repo, 'config', 'remote.origin.pushurl', `${bare}/`) });
    const first = await e.start((cwd) => write(cwd, 'a.ts', 'export const a = 2;\n'));
    expect(await first.waitState(SUCCEEDED_OR_END)).toMatchObject({ state: 'succeeded' });
    expect(JSON.parse(first.run('pr')?.out ?? '{}')).toMatchObject({ kind: 'compare', fallbackReason: 'remote_changed' });
    // Nơi đẩy lên giờ là địa chỉ khác repo của project: session tách ra không đẩy gì.
    const second = await e.start((cwd) => write(cwd, 'b.ts', 'export const b = 1;\n'), 'làm tiếp', first.sessionId);
    expect(await second.waitState(SUCCEEDED_OR_END)).toMatchObject({ state: 'failed', reason: 'workspace_error' });
    expect(fs.readdirSync(out)).toEqual([]);
  }, 120_000);

  /** Check chạy `lines` một lần (lần đầu), với `git(...)` và `bare` là địa chỉ của `origin`. */
  const once = (flag: string, lines: string): string => `import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).trim();
const bare = git('config', '--get', 'remote.origin.url');
if (!fs.existsSync(${JSON.stringify(flag)})) { fs.writeFileSync(${JSON.stringify(flag)}, 'x'); ${lines} }
`;

  it.each([
    ['nơi đẩy lên', "git('config', 'remote.origin.pushurl', bare + '/');"],
    ['cách viết lại địa chỉ', "git('config', 'url.' + bare + '/.insteadOf', bare);"],
    ['hẳn địa chỉ', "git('remote', 'set-url', 'origin', 'https://dev:mat@khac.example.test/a.git');"],
  ])('AC-10-72: check đổi %s của `origin` → bước dừng, địa chỉ được đặt lại; session mới tạo PR bằng đúng địa chỉ cũ', async (_name, lines) => {
    vi.stubEnv(ENV_NAME, ENV_VALUE);
    const out = tempHome('aidev env ');
    const e = await bootEngine({ ...withEnv(tool(out, 'nhóm')), checkScript: once(path.join(tempHome('aidev cờ '), 'x'), lines) });
    const first = await e.start((cwd) => write(cwd, 'a.ts', 'export const a = 2;\n'));
    expect(await first.waitState(SUCCEEDED_OR_END)).toMatchObject({ state: 'failed', reason: 'workspace_error' });
    expect(JSON.parse(first.run('test')?.out ?? '{}')).toMatchObject({ gitConfig: { changes: [{ restored: true }] }, gitConfigError: { cause: 'git_config_changed' } });
    expect(fs.readdirSync(out)).toEqual([]);
    const second = await e.start((cwd) => write(cwd, 'a.ts', 'export const a = 3;\n'));
    expect(await second.waitState(SUCCEEDED_OR_END)).toMatchObject({ state: 'succeeded' });
    expect(JSON.parse(second.run('pr')?.out ?? '{}')).toMatchObject({ kind: 'pr', via: 'command' });
    expect(JSON.parse(fs.readFileSync(path.join(out, 'log.jsonl'), 'utf8'))).toMatchObject({ origin: COMMAND.originUrl });
  }, 120_000);

  it('AC-10-72: check cài hook của repo như `husky` → bước vẫn đạt, PR vẫn tạo bằng lệnh', async () => {
    const check = once(path.join(tempHome('aidev cờ '), 'x'), "git('config', 'core.hooksPath', '.husky/_'); git('remote', 'add', 'fork', bare);");
    const s = await boot((cwd) => write(cwd, 'a.ts', 'export const a = 2;\n'), { ...withEnv(`console.log('${MR_URL}');\n`), checkScript: check });
    expect(await s.waitState(SUCCEEDED_OR_END)).toMatchObject({ state: 'succeeded' });
    expect(JSON.parse(s.run('pr')?.out ?? '{}')).toMatchObject({ kind: 'pr', via: 'command' });
    expect(git(s.repo, 'config', '--get', 'core.hooksPath')).toBe('.husky/_');
  }, 60_000);

  /** Mọi chỗ app giữ lại sau khi lệnh in giá trị; lệnh lỗi (`exit`) hoặc trả link có giá trị (`link`). */
  async function kept(how: 'exit' | 'link') {
    vi.stubEnv(ENV_NAME, ENV_VALUE);
    const all = `[process.env.${ENV_NAME}, encodeURIComponent(process.env.${ENV_NAME})].join(' ')`;
    const s = await boot((cwd) => write(cwd, 'a.ts', 'export const a = 2;\n'), withEnv(
      `console.error('bị từ chối: ' + ${all});\nconsole.log(${all});\n${how === 'exit' ? 'process.exitCode = 1;' : `console.log('${MR_URL}?t=' + encodeURIComponent(process.env.${ENV_NAME}));`}\n`,
    ));
    expect(await s.waitState(SUCCEEDED_OR_END)).toMatchObject({ state: 'succeeded' });
    const rows = (table: string): string => JSON.stringify(s.db.prepare(`SELECT * FROM ${table}`).all());
    return { s, rows };
  }
  const SHAPES = [ENV_VALUE, encodeURIComponent(ENV_VALUE)];
  const clean = (text: string): void => SHAPES.forEach((v) => expect(text).not.toContain(v));

  it.each([['exit', 'command_failed'], ['link', 'command_no_url']] as const)('AC-10-66: lệnh in giá trị (%s) → `step_runs.output_json` đã che, không có link đó', async (how, fallbackReason) => {
    const { rows, s } = await kept(how);
    expect(JSON.parse(s.run('pr')?.out ?? '{}')).toMatchObject({ kind: 'compare', fallbackReason, commandStderrTail: expect.stringContaining('bị từ chối: [REDACTED] [REDACTED]') });
    clean(rows('step_runs'));
  }, 60_000);

  it.each(['exit', 'link'] as const)('AC-10-66: lệnh in giá trị (%s) → bảng `events` không có giá trị', async (how) => {
    const { rows, s } = await kept(how);
    expect(s.events('pr_created')).toHaveLength(1);
    clean(rows('events'));
  }, 60_000);

  it('AC-10-66: mọi bảng còn lại của DB không có giá trị', async () => {
    const { rows, s } = await kept('exit');
    const tables = s.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all<{ name: string }>();
    expect(tables.length).toBeGreaterThan(5);
    for (const t of tables) clean(rows(t.name));
  }, 60_000);

  it('AC-10-66: file app ghi (log, transcript) không có giá trị', async () => {
    const { s } = await kept('exit');
    const files = fs.readdirSync(s.home, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && !f.parentPath.includes('worktrees'));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) clean(fs.readFileSync(path.join(f.parentPath, f.name), 'utf8'));
  }, 60_000);

  it('AC-10-66: lời nhắc gửi agent không có giá trị, kể cả ở session chạy sau đó', async () => {
    vi.stubEnv(ENV_NAME, ENV_VALUE);
    const e = await bootEngine(withEnv(`console.error(process.env.${ENV_NAME});\nprocess.exitCode = 1;\n`));
    for (const n of [2, 3]) {
      const s = await e.start((cwd) => write(cwd, 'a.ts', `export const a = ${n};\n`));
      expect(await s.waitState(SUCCEEDED_OR_END)).toMatchObject({ state: 'succeeded' });
      expect(s.inputs.length).toBeGreaterThanOrEqual(n - 1);
      clean(JSON.stringify(s.inputs));
    }
  }, 90_000);

  it('AC-10-66: lỗi và nội dung PR trả cho màn hình không có giá trị', async () => {
    const { s } = await kept('exit');
    const replies = [await s.call('query', 'session.prContent', { sessionId: s.sessionId }), await s.call('query', 'session.get', { sessionId: s.sessionId })];
    expect(replies).toMatchObject([{ ok: true }, { ok: true }]);
    clean(JSON.stringify([replies, s.errors.map(String)]));
  }, 60_000);

  it('AC-10-66: gói chẩn đoán không có giá trị', async () => {
    const { s } = await kept('exit');
    const res = await s.call('command', 'diagnostics.export', { targetDir: tempHome('aidev chẩn đoán '), includeTranscripts: true }) as { ok: boolean; output: { path: string } };
    expect(res.ok).toBe(true);
    const files = unzip(fs.readFileSync(res.output.path));
    expect(files.size).toBeGreaterThan(0);
    clean([...files.values()].map((b) => b.toString('utf8')).join('\n'));
  }, 60_000);

  it('AC-10-25: lệnh chạy quá giờ → dừng cả cây tiến trình, bước vẫn đạt, branch đã đẩy, link kèm lý do; không gọi gh', async () => {
    prLimit.ms = 8_000;
    const s = await boot((cwd) => write(cwd, 'a.ts', 'export const a = 2;\n'), { ...COMMAND, prScript: `import { spawn } from 'node:child_process';
import fs from 'node:fs';
const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit', windowsHide: true });
fs.writeFileSync('pids.json', JSON.stringify([process.pid, child.pid]));
console.error('đang chờ máy chủ');
setInterval(() => {}, 1000);
` });
    expect(await s.waitState(SUCCEEDED_OR_END)).toMatchObject({ state: 'succeeded' });
    const pids = JSON.parse(fs.readFileSync(path.join(s.ws().path, 'pids.json'), 'utf8')) as number[];
    leftovers.push(...pids);
    expect(pids).toHaveLength(2);
    expect(await waitDead(pids, 5_000)).toBeGreaterThanOrEqual(0);
    const pushedSha = git(s.ws().path, 'rev-parse', 'HEAD');
    expect(JSON.parse(s.run('pr')?.out ?? '{}')).toMatchObject({
      kind: 'compare', fallbackReason: 'command_timeout', commandStderrTail: 'đang chờ máy chủ', pushedSha, url: expect.stringContaining('/-/merge_requests/new?'),
    });
    expect(s.remoteRef(s.ws().branch)).toBe(pushedSha);
    expect(s.gh.some((c) => c.args[0] === 'pr')).toBe(false);
  }, 60_000);

  it.each([['khai `pr.host: bitbucket`', '{ host: bitbucket }'], ['không khai `pr`', undefined]])('AC-10-27: remote Bitbucket, %s → link mở trang tạo PR của Bitbucket, không gọi gh', async (_name, pr) => {
    const s = await boot((cwd) => write(cwd, 'a.ts', 'export const a = 2;\n'), { remote: true, originUrl: 'git@bitbucket.org:team/app.git', ...(pr && { pr }) });
    expect(await s.waitState(SUCCEEDED_OR_END)).toMatchObject({ state: 'succeeded' });
    const url = `https://bitbucket.org/team/app/pull-requests/new?source=${encodeURIComponent(s.ws().branch)}&dest=main`;
    expect(JSON.parse(s.run('pr')?.out ?? '{}')).toMatchObject({ kind: 'compare', url });
    expect(s.gh.some((c) => c.args[0] === 'pr')).toBe(false);
  }, 60_000);

  it('INV-04, INV-21: agent đổi `pr.create` trong worktree, người dùng duyệt thay đổi đó → vẫn chạy lệnh ở commit cấu hình đã tin cậy', async () => {
    const s = await boot((cwd) => write(cwd, '.aidev/project.yaml', `schema: aidev/project@1\npr: ${prBlock('khac.mjs')}\n`), COMMAND);
    expect(await s.waitState(['succeeded', 'failed', 'waiting'])).toMatchObject({ state: 'waiting' });
    const card = s.db.prepare("SELECT id FROM approvals WHERE session_id = ? AND kind = 'policy_override'").get<{ id: string }>(s.sessionId);
    expect(await s.call('command', 'approval.decide', { approvalId: card?.id, decision: 'override', comment: 'chấp nhận sửa cấu hình' })).toMatchObject({ ok: true });
    expect(await s.waitState(['succeeded', 'failed'])).toMatchObject({ state: 'succeeded' });
    expect(fs.readFileSync(path.join(s.ws().path, '.aidev', 'project.yaml'), 'utf8')).toContain('khac.mjs');
    expect(JSON.parse(s.run('pr')?.out ?? '{}')).toMatchObject({ kind: 'pr', url: MR_URL, via: 'command' });
  }, 60_000);

  it('AC-10-06: project không có remote → git.pr passed, kind local, không push, không gọi gh pr create', async () => {
    const s = await boot((cwd) => fs.writeFileSync(path.join(cwd, 'a.ts'), 'export const a = 2;\n'), { remote: false });
    expect(await s.waitState(['succeeded', 'failed', 'waiting'])).toMatchObject({ state: 'succeeded' });
    const head = git(s.ws().path, 'rev-parse', 'HEAD');
    expect(JSON.parse(s.run('pr')?.out ?? '{}')).toEqual({ kind: 'local', pushedSha: head });
    expect(s.events('pushed')).toEqual([]);
    expect(s.events('pr_created')).toMatchObject([{ kind: 'local' }]);
    expect(s.gh.some((c) => c.args[0] === 'pr')).toBe(false);
    // T-01-09: `local` → không có prUrl; branch vẫn có (menu Sao chép tên branch).
    expect(await s.treeNode()).toEqual({ branch: s.ws().branch, prUrl: null });
    // T-03-08: `local` chưa đẩy gì → `pushedSha` null.
    expect(await s.call('query', 'session.get', { sessionId: s.sessionId })).toMatchObject({ ok: true, output: { git: { branch: s.ws().branch, prUrl: null, pushedSha: null } } });
  }, 120_000);
});

const SUCCEEDED_OR_END = ['succeeded', 'failed', 'waiting'];
const write = (dir: string, rel: string, content: string) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), content);
};
/** `pr create` thứ `i` (theo thứ tự gọi) của `gh` giả. */
const prCreates = (calls: readonly { args: readonly string[]; stdin?: string }[]) => calls.filter((c) => c.args[0] === 'pr' && c.args[1] === 'create');

describe('engine-host — kịch bản git.pr trên remote bare + gh giả (T-10-15, F10 R5–R7)', () => {
  it('AC-10-01: agent cài .git/hooks/pre-push (exit 1 + ghi dấu) vào repo chính → push của engine không chạy hook, PR vẫn tạo', async () => {
    let marker = '';
    const s = await boot((cwd, p) => {
      write(cwd, 'a.ts', 'export const a = 2;\n');
      marker = path.join(p.root, 'hook-da-chay.txt');
      write(p.repo, '.git/hooks/pre-push', `#!/bin/sh\necho ran > "${marker.replaceAll('\\', '/')}"\nexit 1\n`);
    }, { remote: true });
    expect(await s.waitState(SUCCEEDED_OR_END)).toMatchObject({ state: 'succeeded' });
    const head = git(s.ws().path, 'rev-parse', 'HEAD');
    expect(s.run('pr')).toMatchObject({ state: 'passed' });
    expect(s.remoteRef(s.ws().branch)).toBe(head);
    expect(fs.existsSync(marker)).toBe(false);
    // Đối chứng: hook đó là hook thật — `git push` thường từ repo chính chạy nó (ghi dấu, push bị chặn).
    expect(() => git(s.repo, 'push', '-q', 'origin', 'HEAD:refs/heads/doi-chung')).toThrow();
    expect(fs.existsSync(marker)).toBe(true);
    expect(s.remoteRef('doi-chung')).toBe('');
  }, 120_000);

  it('AC-10-07: workspace_json bị sửa branch = main khi policy chờ → session failed, không push / PR, main trên remote không đổi; gọi port push trực tiếp tới main cũng bị từ chối', async () => {
    // `tool.cmd` → policy chờ override: lúc đó (sau commit + check, trước pr) sửa `workspace_json.branch` thành `main`.
    const s = await boot((cwd) => write(cwd, 'tool.cmd', '@exit /b 0\n'), { remote: true });
    const mainBefore = s.remoteRef('main');
    expect(mainBefore).toMatch(/^[0-9a-f]{40}$/);
    expect(await s.waitState(SUCCEEDED_OR_END)).toMatchObject({ state: 'waiting' });
    const own = s.ws().branch;
    s.db.prepare("UPDATE sessions SET workspace_json = json_set(workspace_json, '$.branch', 'main') WHERE id = ?").run(s.sessionId);
    const card = s.db.prepare("SELECT id FROM approvals WHERE session_id = ? AND kind = 'policy_override'").get<{ id: string }>(s.sessionId);
    expect(await s.call('command', 'approval.decide', { approvalId: card?.id, decision: 'override', comment: 'chấp nhận tool.cmd' })).toMatchObject({ ok: true });
    // Lõi đọc `workspace_json` qua schema (branch phải là `aidev/<user>/…`) → dừng ngay, bước pr không chạy (fail-closed).
    expect(await s.waitState(['succeeded', 'failed'])).toMatchObject({ state: 'failed' });
    expect(s.run('pr')?.state ?? 'không chạy').not.toBe('passed');
    expect(s.remoteRef('main')).toBe(mainBefore);
    expect(s.events('pushed')).toEqual([]);
    expect(prCreates(s.gh)).toEqual([]);
    // Gọi thẳng port của engine (bỏ qua lõi): main / refspec trỏ về main / namespace khác bị từ chối, branch của chính dev thì được.
    expect(own).toMatch(/^aidev\/[^/]+\/\d+-/);
    const user = own.split('/')[1] ?? '';
    const port = sessionGitPort({ git: s.real.git, mutex: s.real.mutex });
    const { path: wt, gitDir } = JSON.parse(s.db.prepare('SELECT workspace_json AS w FROM sessions WHERE id = ?').get<{ w: string }>(s.sessionId)?.w ?? '{}') as { path: string; gitDir: string };
    const head = git(wt, 'rev-parse', 'HEAD');
    for (const branch of ['main', 'refs/heads/main', `${own}:refs/heads/main`, `aidev/khac/${own.split('/')[2] ?? ''}`]) {
      await expect(port.push({ path: wt, gitDir, sessionId: 'S1', branch, user, checkedSha: head, lfs: false, signal: new AbortController().signal })).rejects.toMatchObject({ reason: 'namespace_violation' });
    }
    expect(s.remoteRef('main')).toBe(mainBefore);
    expect(await port.push({ path: wt, gitDir, sessionId: 'S1', branch: own, user, checkedSha: head, lfs: false, signal: new AbortController().signal })).toBe(true);
    expect(s.remoteRef(own)).toBe(head);
  }, 120_000);

  it('AC-10-12: hai session thật sửa cùng dòng a.ts; PR 1 merge vào main → PR 2 có base_conflict + mục xung đột, worktree của session 2 không đổi', async () => {
    const e = await bootEngine({ remote: true });
    const s1 = await e.start((cwd) => write(cwd, 'a.ts', 'export const a = 2;\n'), 'sửa a lần 1');
    expect(await s1.waitState(SUCCEEDED_OR_END)).toMatchObject({ state: 'succeeded' });
    const pr1 = JSON.parse(s1.run('pr')?.out ?? '{}') as { kind: string; pushedSha: string; baseStatus?: { conflicts: string[] } };
    expect(pr1).toMatchObject({ kind: 'pr', url: PR_URL });
    expect(pr1.baseStatus?.conflicts ?? []).toEqual([]);
    const branch1 = s1.ws().branch;
    // Session 2 tạo khi PR 1 chưa merge (base đã chốt = main cũ); trong lượt agent, PR 1 được merge (ff) vào main.
    const s2 = await e.start((cwd, p) => {
      write(cwd, 'a.ts', 'export const a = 4;\n');
      const m = path.join(p.root, 'merge PR 1');
      git(p.root, 'clone', '-q', p.bare ?? '', m);
      git(m, 'merge', '-q', '--ff-only', `origin/${branch1}`);
      git(m, 'push', '-q', 'origin', 'main');
    }, 'sửa a lần 2');
    expect(await s2.waitState(SUCCEEDED_OR_END)).toMatchObject({ state: 'succeeded' });
    expect(s2.remoteRef('main')).toBe(pr1.pushedSha);
    const head2 = git(s2.ws().path, 'rev-parse', 'HEAD');
    expect(s2.ws().branch).not.toBe(branch1);
    expect(JSON.parse(s2.run('pr')?.out ?? '{}')).toEqual({ kind: 'pr', url: PR_URL, via: 'gh', bodyBlockHash: expect.stringMatching(/^[0-9a-f]{64}$/), pushedSha: head2, baseStatus: { aheadBy: 1, conflicts: ['a.ts'] } });
    expect(s2.remoteRef(s2.ws().branch)).toBe(head2);
    expect(s1.events('base_conflict')).toEqual([]);
    expect(s2.events('base_conflict')).toEqual([{ aheadBy: 1, files: ['a.ts'] }]);
    const [c1, c2] = prCreates(s2.gh);
    expect(c1?.stdin).not.toContain('## Xung đột với base');
    expect(c2?.stdin).toContain('## Xung đột với base');
    expect(c2?.stdin).toContain('`a.ts`');
    // Không merge / rebase vào worktree.
    expect(fs.readFileSync(path.join(s2.ws().path, 'a.ts'), 'utf8')).toBe('export const a = 4;\n');
    expect(worktreeStatus(s2.ws().path)).toBe('');
    expect(git(s2.ws().path, 'rev-list', '--count', `${pr1.pushedSha}..HEAD`)).toBe('1');
  }, 180_000);

  // Runner / máy không có `git lfs` → skip (CI windows-latest có sẵn git-lfs trong Git for Windows).
  it.skipIf(!hasLfs)('AC-10-17: repo LFS, agent thêm art/thiết kế.psd → commit là con trỏ, sau git.pr clone mới từ remote có nội dung thật', async () => {
    const s = await boot((cwd) => write(cwd, 'art/thiết kế.psd', 'NỘI-DUNG-THẬT-123'), { remote: true, lfs: true });
    expect(await s.waitState(SUCCEEDED_OR_END)).toMatchObject({ state: 'succeeded' });
    const { path: wt, branch, lfs } = s.ws();
    expect(lfs).toBe(true);
    const head = git(wt, 'rev-parse', 'HEAD');
    expect(git(wt, 'cat-file', '-p', `${head}:art/thiết kế.psd`)).toMatch(/^version https:\/\/git-lfs/);
    expect(s.events('pushed')).toMatchObject([{ branch, sha: head, lfs: true }]);
    expect(s.remoteRef(branch)).toBe(head);
    const clone = path.join(s.root, 'clone mới');
    execFileSync('git', [
      '-c', 'filter.lfs.smudge=git-lfs smudge -- %f', '-c', 'filter.lfs.process=git-lfs filter-process', '-c', 'filter.lfs.required=true',
      'clone', '-q', '-b', branch, s.bare ?? '', clone,
    ], { cwd: s.root, stdio: ['ignore', 'pipe', 'pipe'] });
    expect(fs.readFileSync(path.join(clone, 'art', 'thiết kế.psd'), 'utf8')).toBe('NỘI-DUNG-THẬT-123');
  }, 120_000);

  // Ổ đĩa tắt tên 8.3 (runner CI có thể tắt) → skip; chạy đủ trên máy Owner ở T-10-16.
  it('AC-10-05: project đăng ký bằng đường dẫn 8.3 + khoảng trắng + Unicode, AIDEV_HOME và TEMP dạng 8.3 → worktree, commit, check, push, PR', async (ctx) => {
    const root = tempHome('aidev pr 83 ');
    const short = shortPath(root);
    if (!short.includes('~')) {
      ctx.skip('ổ đĩa tắt tên 8.3 — không kiểm được');
      return;
    }
    fs.mkdirSync(path.join(root, 'home aidev'));
    fs.mkdirSync(path.join(root, 'tạm thời'));
    const saved = { TEMP: process.env.TEMP, TMP: process.env.TMP };
    process.env.TEMP = process.env.TMP = path.join(short, 'tạm thời');
    try {
      const s = await boot((cwd) => write(cwd, 'thư mục con/tệp mới.ts', 'export const b = 1;\n'), {
        remote: true, root, home: path.join(short, 'home aidev'), registerPath: (repo) => path.join(short, path.basename(repo)),
      });
      expect(await s.waitState(SUCCEEDED_OR_END)).toMatchObject({ state: 'succeeded' });
      const head = git(s.ws().path, 'rev-parse', 'HEAD');
      expect(JSON.parse(s.run('pr')?.out ?? '{}')).toMatchObject({ kind: 'pr', url: PR_URL, pushedSha: head });
      expect(s.remoteRef(s.ws().branch)).toBe(head);
      expect(git(s.ws().path, '-c', 'core.quotePath=false', 'show', '--name-only', '--format=', 'HEAD')).toContain('tệp mới.ts');
    } finally {
      if (saved.TEMP === undefined) delete process.env.TEMP;
      else process.env.TEMP = saved.TEMP;
      if (saved.TMP === undefined) delete process.env.TMP;
      else process.env.TMP = saved.TMP;
    }
  }, 120_000);
});

describe('engine-host — Huỷ khi check đang chạy (T-03-07, F03 R8)', () => {
  /** PID do chính check của test ghi ra; chỉ kiểm và dọn đúng các PID này. */
  const pids = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map(Number) : []);
  const alive = (pid: number) => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };

  it('AC-03-02 (engine), AC-08-07, NFR-05: session.cancel → session + step run cancelled ≤ 10 s, cây tiến trình của check đã chết, không chạy bước sau', async () => {
    const file = path.join(tempHome('aidev pid '), 'pids.txt');
    // Check sinh một tiến trình con; cả hai ghi PID rồi chạy mãi.
    const script = `import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';
if (process.argv[2] !== 'con') spawn(process.execPath, [process.argv[1], 'con'], { stdio: 'ignore', windowsHide: true });
appendFileSync(${JSON.stringify(file)}, process.pid + '\\n');
setInterval(() => undefined, 1000);
`;
    const s = await boot((cwd) => fs.writeFileSync(path.join(cwd, 'a.ts'), 'export const a = 2;\n'), { remote: false, checkScript: script });
    try {
      for (let i = 0; i < 3000 && pids(file).length < 2; i++) await new Promise((r) => setTimeout(r, 20));
      const tree = pids(file);
      expect(tree).toHaveLength(2);
      expect(tree.every(alive)).toBe(true);
      expect(s.run('test')?.state).toBe('running');
      const t0 = Date.now();
      expect(await s.call('command', 'session.cancel', { sessionId: s.sessionId })).toMatchObject({ ok: true, output: { session: { state: 'cancelled' } } });
      expect(s.run('test')?.state).toBe('running'); // bước còn đang kill cây tiến trình
      while (s.run('test')?.state === 'running' && Date.now() - t0 < 15_000) await new Promise((r) => setTimeout(r, 10));
      // Step run chỉ đóng khi bước đã dừng → lúc này cây tiến trình phải chết rồi, không chờ thêm.
      expect(tree.filter(alive)).toEqual([]);
      expect(Date.now() - t0).toBeLessThan(10_000);
      expect(s.run('test')).toMatchObject({ state: 'cancelled', reason: null });
      expect(await s.waitState(['cancelled'])).toMatchObject({ state: 'cancelled' });
      expect(s.run('policy')).toBeUndefined();
      expect(s.run('pr')).toBeUndefined();
    } finally {
      for (const pid of pids(file).filter(alive)) process.kill(pid);
    }
  }, 120_000);
});
