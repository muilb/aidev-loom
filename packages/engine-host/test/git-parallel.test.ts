// T-10-14: kịch bản song song + nhiều dev qua engine thật + git thật + remote bare cục bộ + `gh` giả + provider-fake
// (02 §17, F10 R1, R1b, R1c, R7):
// - AC-10-09 / INV-19: 4 session cùng bắt đầu trên một repo, mỗi session 5 lượt agent + 5 `git.commit`, rồi check →
//   policy → `git.pr` (push) → 4 worktree, 4 branch, không lỗi `.lock` (đếm ở GitClient), `git fsck` sạch. Lặp
//   `AIDEV_T1014_REPEAT` vòng (mỗi vòng repo + engine riêng; `AIDEV_T1014_PARALLEL` vòng chạy cùng lúc, mặc định 2): CI
//   (`CI` có giá trị) mặc định 20 vòng như AC; máy local mặc định 3 vòng.
// - AC-10-11: `index.lock` của process ngoài trong gitdir của worktree → `git.commit` thử lại 3 lần rồi
//   `failed: workspace_error`; file `.lock` còn nguyên.
// - AC-10-13, AC-10-14: ba bản app (ba `AIDEV_HOME`), cùng `seq` 7, cùng tiêu đề, cùng remote: dev A (hai bản),
//   dev B (`user.email` khác) → `aidev/a/7-…`, `aidev/b/7-…`, bản A thứ hai → `-2`; không push nào bị từ chối / đè;
//   port push gọi trực tiếp của A lên `aidev/b/…` bị từ chối.
// - AC-10-15: `main` local cũ hơn `origin/main` 5 commit → base mặc định = `origin/main` sau fetch; base local = `main`.
// - AC-10-18: 3 session tạo trong 60 s → một lần fetch; mất mạng sau 60 s → base `origin/main` đã có, `fetchStale`.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type GhClient, type GitClient, RepoMutex, createDefaultGit, createGitWorkspace, isGitLockError } from '@aidev/adapter-git';
import type { AgentEvent, AgentRunInput, AuditKeyring, ProcessResult } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { createFakeProvider, type FakeStep } from '@aidev/provider-fake';
import { afterEach, describe, expect, it } from 'vitest';
import { EMPTY_HOOKS_DIR, type Engine, sessionGitPort, startEngine } from '../src/index.ts';
import { fixture, pushCommits } from './git-fixture.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const PR_URL = 'https://github.example/o/r/pull/7';
/** Số vòng của AC-10-09: CI chạy đủ 20 (AC); máy local 3, đặt `AIDEV_T1014_REPEAT=20` để chạy đủ. */
const REPEAT = Number(process.env.AIDEV_T1014_REPEAT ?? (process.env.CI ? '20' : '3'));
/** Số vòng chạy cùng lúc (mỗi vòng repo + engine riêng); `AIDEV_T1014_PARALLEL=1` chạy tuần tự. */
const PARALLEL = Math.max(1, Number(process.env.AIDEV_T1014_PARALLEL ?? '2'));
const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();

/** `par`: 5 × (agent + commit) → check → [policy] → pr. `pr`: như `par` với một commit. `one`: một lượt agent trong worktree. `noop`: không worktree. */
const WORKFLOWS: Record<string, string> = {
  par: `schema: aidev/workflow@1
id: par
title: Song song
workspace: worktree
input:
  request: required
steps:
${[1, 2, 3, 4, 5].map((n) => `  - id: code${n}
    uses: agent
    with: { role: implementer, profile: workspace-write, prompt: "lượt ${n}" }
  - id: commit${n}
    uses: git.commit
    with: { message: "{{session.title}} ${n}" }
`).join('')}  - id: test
    uses: check
    with: { checks: [unit] }
  - id: pr
    uses: git.pr
`,
  pr: `schema: aidev/workflow@1
id: pr
title: Một commit rồi PR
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
`,
  one: `schema: aidev/workflow@1
id: one
title: Một lượt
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
`,
  noop: `schema: aidev/workflow@1
id: noop
title: Không worktree
workspace: none
input:
  request: required
steps:
  - id: code
    uses: agent
    with: { role: implementer, profile: read-only, prompt: "đọc" }
`,
};

const done = (input: AgentRunInput): FakeStep[] => {
  const events: AgentEvent[] = [
    { type: 'text', text: 'xong' },
    { type: 'usage', scope: 'call', input: 10, output: 5, cacheRead: 0, cacheWrite: 0 },
    { type: 'usage', scope: 'session_total', input: 10, output: 5, cacheRead: 0, cacheWrite: 0 },
    { type: 'done', sdkSessionId: input.resumeSessionId ?? 'fake-session', finalText: 'xong' },
  ];
  return events.map((event) => ({ kind: 'event', event }));
};

/** `gh` giả: `login` null → `gh api user` lỗi (namespace lấy từ `user.email`); `pr create` in link PR. */
function fakeGh(login: string | null): GhClient {
  const res = (exitCode: number, stdout: string): ProcessResult => ({ outcome: 'exited', exitCode, stdout, stderr: '', truncated: false, durationMs: 1, treeKill: 'job-object' });
  return {
    run(_cwd, args) {
      if (args[0] === 'api') return Promise.resolve(login === null ? res(1, '') : res(0, `${login}\n`));
      if (args[0] === 'pr' && args[1] === 'create') return Promise.resolve(res(0, `${PR_URL}\n`));
      return Promise.resolve(res(0, ''));
    },
  };
}

/** Repo `main` (+ `checks.yaml`) đã đẩy lên remote bare `remote.git`. */
function remoteRepo(): { root: string; bare: string; repo: string } {
  const root = fixture('aidev song song ', '', (home) => {
    const [bare, repo] = [path.join(home, 'remote.git'), path.join(home, 'dự án')];
    fs.mkdirSync(path.join(repo, '.aidev'), { recursive: true });
    git(home, 'init', '-q', '--bare', '-b', 'main', bare);
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'user.name', 'Dev');
    git(repo, 'config', 'user.email', 'dev@example.invalid');
    fs.writeFileSync(path.join(repo, '.aidev', 'checks.yaml'), 'schema: aidev/checks@1\nchecks:\n  unit: { run: "git --version", timeout: 60 }\n');
    fs.writeFileSync(path.join(repo, 'a.ts'), 'export const a = 1;\n');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'một');
    git(repo, 'remote', 'add', 'origin', bare);
    git(repo, 'push', '-q', '-u', 'origin', 'main');
  });
  return { root, bare: path.join(root, 'remote.git'), repo: path.join(root, 'dự án') };
}

/** Bản clone của dev (`user.email` riêng) — một máy / một bản app. */
function devClone(root: string, bare: string, name: string, email: string): string {
  const dir = path.join(root, name);
  git(root, 'clone', '-q', bare, dir);
  git(dir, 'config', 'user.name', name);
  git(dir, 'config', 'user.email', email);
  return dir;
}

type Db = Engine['services']['db'];
type Turn = (cwd: string, turn: number, db: Db) => void;

interface BootOpts {
  repo: string;
  /** Mặc định: mỗi lượt ghi `f.txt` mới. */
  onTurn?: Turn;
  login?: string | null;
  now?: () => number;
  lockRetryDelaysMs?: readonly number[];
}

/** git của engine như `defaultEngineGit`, thêm đếm `fetch` + lỗi `.lock` ở GitClient (mọi lệnh, kể cả qua `pinGit`). */
function countingGit(home: string, o: BootOpts) {
  const mutex = new RepoMutex();
  const { git: raw } = createDefaultGit({ mutex, emptyHooksDir: path.join(home, EMPTY_HOOKS_DIR) });
  const counts = { fetch: 0, lockErrors: 0 };
  const watch = async <T>(p: Promise<T>): Promise<T> => {
    try {
      return await p;
    } catch (e) {
      if (isGitLockError(e)) counts.lockErrors++;
      throw e;
    }
  };
  const client: GitClient = {
    run: (cwd, args, opts) => {
      if (args[0] === 'fetch') counts.fetch++;
      return watch(raw.run(cwd, args, opts));
    },
    out: (cwd, args, opts) => watch(raw.out(cwd, args, opts)),
  };
  const gh = fakeGh(o.login === undefined ? 'dev-a' : o.login);
  const workspace = createGitWorkspace({
    git: client, mutex, gh, ...(o.now ? { now: o.now } : {}), ...(o.lockRetryDelaysMs ? { lockRetryDelaysMs: o.lockRetryDelaysMs } : {}),
  });
  return { engineGit: { git: client, mutex, workspace, gh }, counts };
}

async function bootEngine(o: BootOpts) {
  const errors: unknown[] = [];
  const home = tempHome();
  const { engineGit, counts } = countingGit(home, o);
  const wfDir = tempHome('aidev wf ');
  for (const [id, yaml] of Object.entries(WORKFLOWS)) fs.writeFileSync(path.join(wfDir, `${id}.yaml`), yaml);
  const turns = new Map<string, number>();
  const onTurn: Turn = o.onTurn ?? ((cwd, n) => fs.writeFileSync(path.join(cwd, 'f.txt'), `${path.basename(cwd)} lượt ${n}\n`));
  let db: Db | null = null;
  const providers = createProviderRegistry();
  providers.register(createFakeProvider({
    script: (input) => {
      const n = (turns.get(input.cwd) ?? 0) + 1;
      turns.set(input.cwd, n);
      if (db) onTurn(input.cwd, n, db);
      return done(input);
    },
  }));
  const engine = startEngine({
    aidevHome: home, keyring: RING, dbFile: ':memory:', providers, git: engineGit, workflowsDir: wfDir, hiddenWorkflows: [],
    onError: (e) => errors.push(e),
  });
  db = engine.services.db;
  const edb = db;
  engines.push(engine);
  let seq = 0;
  const call = async (kind: 'query' | 'command', name: string, input: unknown) =>
    (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as { ok: boolean; output?: unknown; error?: unknown };
  expect(await call('command', 'settings.update', {
    agents: { roles: { implementer: { chain: [{ provider: 'fake', model: 'fake-large' }] } } },
    limits: { maxParallel: 4, maxPerProject: 4, providers: { fake: { maxConcurrent: 4 } } },
  })).toMatchObject({ ok: true });
  const reg = (await call('command', 'project.register', { path: o.repo })) as {
    ok: boolean; output: { project: { id: string }; trust: { configSha: string; commandsHash: string } }; error?: unknown;
  };
  expect(reg.error).toBeUndefined();
  const projectId = reg.output.project.id;
  const { configSha, commandsHash } = reg.output.trust;
  expect((await call('command', 'project.trust', { projectId, configSha, commandsHash })).error).toBeUndefined();

  const view = (sessionId: string) => {
    const state = () => edb.prepare('SELECT state, state_reason AS reason FROM sessions WHERE id = ?').get<{ state: string; reason: string | null }>(sessionId);
    return {
      sessionId,
      async waitState(states: readonly string[] = ['succeeded', 'failed', 'waiting']) {
        for (let i = 0; i < 27_000; i++) {
          const s = state();
          if (s && states.includes(s.state)) return s;
          await new Promise((res) => setTimeout(res, 20));
        }
        throw new Error(`hết giờ: ${JSON.stringify(state())} ${JSON.stringify(errors.map(String))}`);
      },
      ws: () => JSON.parse(edb.prepare('SELECT workspace_json AS w FROM sessions WHERE id = ?').get<{ w: string | null }>(sessionId)?.w ?? '{}') as { path: string; branch: string; gitDir: string },
      pin: () => JSON.parse(edb.prepare('SELECT workspace_pin_json AS p FROM sessions WHERE id = ?').get<{ p: string | null }>(sessionId)?.p ?? '{}') as {
        baseSha: string; baseRef: string; user: string; fetchedAt?: number; fetchStale?: true;
      },
      seq: () => edb.prepare('SELECT seq FROM sessions WHERE id = ?').get<{ seq: number }>(sessionId)?.seq,
      run: (stepId: string) =>
        edb.prepare('SELECT state, reason, output_json AS out FROM step_runs WHERE session_id = ? AND step_id = ? ORDER BY rowid DESC LIMIT 1')
          .get<{ state: string; reason: string | null; out: string | null }>(sessionId, stepId),
    };
  };
  const start = async (workflowId: string, title: string, base: 'remote' | 'local' | null = 'remote') => {
    const created = (await call('command', 'session.create', {
      workflowId, projectId, request: title, title, ...(base ? { base: { kind: base, branch: 'main' } } : {}),
    })) as { ok: boolean; output: { session: { id: string } }; error?: unknown };
    expect(created.error).toBeUndefined();
    return view(created.output.session.id);
  };
  return { call, start, counts, errors, engineGit, db: edb };
}

const remoteRef = (bare: string, branch: string) => git(path.dirname(bare), 'ls-remote', bare, `refs/heads/${branch}`).split(/\s+/)[0] ?? '';
const fsckClean = (dir: string) => execFileSync('git', ['fsck', '--no-progress', '--no-dangling'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
/** File `*.lock` còn sót trong thư mục git (đệ quy). */
const leftoverLocks = (gitDir: string): string[] =>
  (fs.readdirSync(gitDir, { recursive: true }) as string[]).filter((f) => String(f).endsWith('.lock'));

/** Một vòng AC-10-09: repo + remote + engine riêng, 4 session `par` tạo cùng lúc. */
async function parallelRound(): Promise<void> {
  const r = remoteRepo();
  const e = await bootEngine({ repo: r.repo });
  const ss = await Promise.all([1, 2, 3, 4].map((n) => e.start('par', `song song ${n}`)));
  const states = await Promise.all(ss.map((s) => s.waitState()));
  expect(states.map((s) => s.state), JSON.stringify(e.errors.map(String))).toEqual(['succeeded', 'succeeded', 'succeeded', 'succeeded']);
  // Mọi lệnh git của engine (kể cả qua `pinGit`) đi qua GitClient đếm: không một lỗi `.lock` nào (kể cả lỗi đã thử lại).
  expect(e.counts.lockErrors).toBe(0);
  expect(new Set(ss.map((s) => s.ws().branch)).size).toBe(4);
  expect(new Set(ss.map((s) => s.ws().path)).size).toBe(4);
  for (const s of ss) {
    const { path: wt, branch } = s.ws();
    const head = git(wt, 'rev-parse', 'HEAD');
    expect(git(wt, 'rev-list', '--count', `${s.pin().baseSha}..HEAD`)).toBe('5');
    expect(JSON.parse(s.run('pr')?.out ?? '{}')).toMatchObject({ kind: 'pr', pushedSha: head });
    expect(remoteRef(r.bare, branch)).toBe(head);
  }
  expect(git(r.repo, 'worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).length).toBe(5);
  fsckClean(r.repo);
  fsckClean(r.bare);
  expect(leftoverLocks(path.join(r.repo, '.git'))).toEqual([]);
}

describe('engine-host — song song + nhiều dev trên remote bare (T-10-14, 02 §17)', () => {
  // Các vòng độc lập (repo + engine riêng) chạy theo lô `PARALLEL` vòng cùng lúc để CI chạy đủ 20 vòng trong thời gian hợp lý.
  for (let first = 1; first <= REPEAT; first += PARALLEL) {
    const n = Math.min(PARALLEL, REPEAT - first + 1);
    it(`AC-10-09, INV-19: vòng ${first}–${first + n - 1}/${REPEAT} — mỗi vòng 4 session cùng bắt đầu trên một repo × 5 commit + push → 4 worktree, 4 branch, không lỗi .lock, fsck sạch`, async () => {
      await Promise.all(Array.from({ length: n }, () => parallelRound()));
    }, 600_000);
  }

  it('AC-10-11, INV-19: index.lock của process ngoài trong gitdir của worktree → git.commit thử lại 3 lần rồi failed: workspace_error; .lock còn nguyên', async () => {
    const r = remoteRepo();
    let lock = '';
    const e = await bootEngine({
      repo: r.repo,
      onTurn: (cwd, _n, db) => {
        fs.writeFileSync(path.join(cwd, 'a.ts'), 'export const a = 2;\n');
        const ws = JSON.parse(db.prepare('SELECT workspace_json AS w FROM sessions WHERE workspace_json IS NOT NULL').get<{ w: string }>()?.w ?? '{}') as { gitDir: string };
        lock = path.join(ws.gitDir, 'index.lock');
        fs.writeFileSync(lock, 'process ngoài đang giữ');
      },
    });
    const s = await e.start('one', 'khoá ngoài');
    const t0 = Date.now();
    expect(await s.waitState()).toMatchObject({ state: 'failed' });
    expect(s.run('commit')).toMatchObject({ state: 'failed', reason: 'workspace_error' });
    // 1 lần đầu + 3 lần thử lại (1 / 2 / 4 s, 02 §14.1) — mọi lần đều gặp .lock.
    expect(e.counts.lockErrors).toBe(4);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(6_000);
    expect(fs.readFileSync(lock, 'utf8')).toBe('process ngoài đang giữ');
    expect(git(s.ws().path, 'rev-parse', 'HEAD')).toBe(s.pin().baseSha);
  }, 120_000);

  it('AC-10-13, AC-10-14: ba bản app cùng seq 7, cùng tiêu đề, cùng remote — dev A (2 bản) và dev B (user.email khác) → aidev/a/7-…, aidev/b/7-…, aidev/a/7-…-2; không push nào bị từ chối / đè', async () => {
    const r = remoteRepo();
    const devs = [
      { name: 'máy A', email: 'a@example.invalid' },
      { name: 'máy B', email: 'b@example.invalid' },
      { name: 'máy A thứ hai', email: 'a@example.invalid' },
    ];
    const out: { branch: string; head: string; wt: string; gitDir: string; engineGit: { git: GitClient; mutex: RepoMutex } }[] = [];
    for (const d of devs) {
      // `gh` không đăng nhập → namespace = phần trước `@` của `user.email` (R1).
      const e = await bootEngine({ repo: devClone(r.root, r.bare, d.name, d.email), login: null });
      // Mỗi bản app có DB riêng: một session không worktree mang seq 6 → session kế tiếp có seq 7.
      const warm = await e.start('noop', 'khởi động', null);
      expect(await warm.waitState()).toMatchObject({ state: 'succeeded' });
      e.db.prepare('UPDATE sessions SET seq = 6 WHERE id = ?').run(warm.sessionId);
      const s = await e.start('pr', 'Sửa hàm tính tổng');
      expect(s.seq()).toBe(7);
      expect(await s.waitState()).toMatchObject({ state: 'succeeded' });
      const { branch, path: wt, gitDir } = s.ws();
      const head = git(wt, 'rev-parse', 'HEAD');
      expect(JSON.parse(s.run('pr')?.out ?? '{}')).toMatchObject({ kind: 'pr', pushedSha: head });
      out.push({ branch, head, wt, gitDir, engineGit: e.engineGit });
    }
    const [a, b, a2] = out as [(typeof out)[0], (typeof out)[0], (typeof out)[0]];
    expect(a.branch).toMatch(/^aidev\/a\/7-[a-z0-9-]+$/);
    expect(b.branch).toBe(a.branch.replace(/^aidev\/a\//, 'aidev/b/'));
    expect(a2.branch).toBe(`${a.branch}-2`);
    // Không đè: mỗi branch trên remote là đúng HEAD của bản đã đẩy nó.
    for (const x of out) expect(remoteRef(r.bare, x.branch)).toBe(x.head);
    // AC-10-14: port push của A gọi trực tiếp lên branch của B → từ chối, branch của B không đổi.
    const port = sessionGitPort({ git: a.engineGit.git, mutex: a.engineGit.mutex });
    await expect(port.push({ path: a.wt, gitDir: a.gitDir, branch: b.branch, user: 'a', checkedSha: a.head, lfs: false, signal: new AbortController().signal }))
      .rejects.toMatchObject({ reason: 'namespace_violation' });
    expect(remoteRef(r.bare, b.branch)).toBe(b.head);
    fsckClean(r.bare);
  }, 240_000);

  it('AC-10-15: main local cũ hơn origin/main 5 commit → session mặc định có baseSha = origin/main sau fetch; base local → main local', async () => {
    const r = remoteRepo();
    const localMain = git(r.repo, 'rev-parse', 'main');
    const teamTip = pushCommits(r.bare, Array.from({ length: 5 }, (_, i) => ({ [`team-${i}.txt`]: `${i}\n` })));
    const e = await bootEngine({ repo: r.repo });
    const remote = await e.start('one', 'base remote', 'remote');
    const local = await e.start('one', 'base local', 'local');
    for (const s of [remote, local]) expect(await s.waitState()).toMatchObject({ state: 'succeeded' });
    expect(remote.pin()).toMatchObject({ baseSha: teamTip, baseRef: 'origin/main' });
    expect(local.pin()).toMatchObject({ baseSha: localMain, baseRef: 'main' });
    expect(local.pin().fetchedAt).toBeUndefined();
    // Worktree tạo đúng từ base đã chốt: commit duy nhất của session nằm ngay trên base.
    expect(git(remote.ws().path, 'rev-parse', 'HEAD~1')).toBe(teamTip);
    expect(git(local.ws().path, 'rev-parse', 'HEAD~1')).toBe(localMain);
    expect(git(r.repo, 'rev-list', '--count', `${localMain}..${teamTip}`)).toBe('5');
  }, 120_000);

  it('AC-10-18: 3 session tạo trong 60 s → một lần fetch; mất mạng sau 60 s → base origin/main đã có, fetchStale, session vẫn chạy', async () => {
    const r = remoteRepo();
    let now = 1_700_000_000_000;
    const e = await bootEngine({ repo: r.repo, now: () => now });
    const before = e.counts.fetch;
    const three = await Promise.all([1, 2, 3].map((n) => e.start('one', `cùng lúc ${n}`)));
    expect(e.counts.fetch - before).toBe(1);
    const tip = git(r.repo, 'rev-parse', 'origin/main');
    for (const s of three) expect(s.pin()).toMatchObject({ baseSha: tip, baseRef: 'origin/main', fetchedAt: now });
    for (const s of three) expect(s.pin().fetchStale).toBeUndefined();
    for (const s of three) expect(await s.waitState()).toMatchObject({ state: 'succeeded' });

    // Mất mạng (remote không còn), quá cửa sổ 60 s → fetch thật, lỗi → dùng origin/main đã có, đánh dấu stale.
    git(r.repo, 'remote', 'set-url', 'origin', path.join(r.root, 'không còn mạng.git'));
    const fetchedAt = now;
    now += 61_000;
    const offline = await e.start('one', 'mất mạng');
    expect(e.counts.fetch - before).toBe(2);
    expect(offline.pin()).toMatchObject({ baseSha: tip, baseRef: 'origin/main', fetchedAt, fetchStale: true });
    expect(await offline.waitState()).toMatchObject({ state: 'succeeded' });
  }, 120_000);
});
