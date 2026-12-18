// T-10-11: engine thật + git thật + remote bare cục bộ + `gh` giả + provider-fake — workflow `code → commit → test (check)
// → [policy lõi tự chèn] → pr`: PR đẩy đúng `checkedSha` của policy (INV-06, INV-08), remote ref == `pushedSha` (AC-10-03),
// base tiến + xung đột → event `base_conflict` + mục "Xung đột với base" trong body, PR vẫn tạo, worktree không đổi (AC-10-12),
// HEAD đổi sau policy → không push (AC-10-02), từ chối override policy → không PR (INV-08), không remote → `local` (AC-10-06).
// Kịch bản đầy đủ trên remote bare (hook pre-push, LFS, đường dẫn 8.3, push tới main…) là T-10-15.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { GhClient } from '@aidev/adapter-git';
import type { AgentEvent, AgentRunInput, AuditKeyring, ProcessResult } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { createFakeProvider, type FakeStep } from '@aidev/provider-fake';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultEngineGit, type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const PR_URL = 'https://github.example/o/r/pull/9';
const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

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

/** Project (clone của remote bare khi `remote`) có `checks.yaml` với check `unit` chạy `git --version`. */
function project(remote: boolean): { repo: string; bare: string | null; root: string } {
  const root = tempHome('aidev pr ');
  const repo = path.join(root, 'dự án');
  fs.mkdirSync(path.join(repo, '.aidev'), { recursive: true });
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 'Dev');
  git(repo, 'config', 'user.email', 'dev@example.invalid');
  fs.writeFileSync(path.join(repo, '.aidev', 'checks.yaml'), 'schema: aidev/checks@1\nchecks:\n  unit: { run: "git --version", timeout: 60 }\n');
  fs.writeFileSync(path.join(repo, 'a.ts'), 'export const a = 1;\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'một');
  if (!remote) return { repo, bare: null, root };
  const bare = path.join(root, 'remote.git');
  git(root, 'init', '-q', '--bare', '-b', 'main', bare);
  git(repo, 'remote', 'add', 'origin', bare);
  git(repo, 'push', '-q', '-u', 'origin', 'main');
  git(repo, 'fetch', '-q', 'origin');
  return { repo, bare, root };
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
    { type: 'done', sdkSessionId: input.resumeSessionId ?? 'fake-session', finalText: text },
  ];
  return events.map((event) => ({ kind: 'event', event }));
};

async function boot(agent: (cwd: string, p: { root: string; bare: string | null }) => void, o: { remote: boolean }) {
  const p = project(o.remote);
  const errors: unknown[] = [];
  const home = tempHome();
  const real = defaultEngineGit(home, (e) => errors.push(e));
  if (!real) throw new Error('không có git');
  const fake = fakeGh();
  const wfDir = tempHome('aidev wf ');
  fs.writeFileSync(path.join(wfDir, 'e2e-pr.yaml'), WORKFLOW);
  const providers = createProviderRegistry();
  providers.register(createFakeProvider({ script: (input) => (agent(input.cwd, p), done(input, 'xong')) }));
  const engine = startEngine({
    aidevHome: home, keyring: RING, dbFile: ':memory:', providers, git: { ...real, gh: fake.gh }, workflowsDir: wfDir, hiddenWorkflows: [],
    onError: (e) => errors.push(e),
  });
  engines.push(engine);
  let seq = 0;
  const call = async (kind: 'query' | 'command', name: string, input: unknown) =>
    (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as { ok: boolean; output?: unknown; error?: unknown };
  expect(await call('command', 'settings.update', { agents: { roles: { implementer: { chain: [{ provider: 'fake', model: 'fake-large' }] } } } })).toMatchObject({ ok: true });
  const reg = (await call('command', 'project.register', { path: p.repo })) as { ok: boolean; output: { project: { id: string }; trust: { configSha: string; commandsHash: string } } };
  expect(reg.ok).toBe(true);
  const projectId = reg.output.project.id;
  const { configSha, commandsHash } = reg.output.trust;
  const trusted = await call('command', 'project.trust', { projectId, configSha, commandsHash });
  expect(trusted.error).toBeUndefined();
  const created = (await call('command', 'session.create', {
    workflowId: 'e2e-pr', projectId, request: 'sửa a', base: { kind: o.remote ? 'remote' : 'local', branch: 'main' },
  })) as { ok: boolean; output: { session: { id: string } }; error?: unknown };
  expect(created.error).toBeUndefined();
  const sessionId = created.output.session.id;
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
  const ws = () => JSON.parse(db.prepare('SELECT workspace_json AS w FROM sessions WHERE id = ?').get<{ w: string }>(sessionId)?.w ?? '{}') as { path: string; branch: string };
  const run = (stepId: string) =>
    db.prepare('SELECT state, reason, checked_sha AS sha, output_json AS out FROM step_runs WHERE session_id = ? AND step_id = ? ORDER BY rowid DESC LIMIT 1')
      .get<{ state: string; reason: string | null; sha: string | null; out: string | null }>(sessionId, stepId);
  const events = (type: string) =>
    db.prepare('SELECT payload_json AS p FROM events WHERE session_id = ? AND type = ? ORDER BY id').all<{ p: string }>(sessionId, type).map((r) => JSON.parse(r.p) as Record<string, unknown>);
  const remoteRef = (branch: string) => (p.bare ? git(p.root, 'ls-remote', p.bare, `refs/heads/${branch}`).split(/\s+/)[0] ?? '' : '');
  // T-01-09, AC-01-13 (engine): node của session trong `session.tree` qua router (branch / prUrl cho menu Mở PR).
  const treeNode = async () => {
    const t = (await call('query', 'session.tree', {})) as { ok: boolean; output: { projects: { roots: { id: string; branch: string | null; prUrl: string | null }[] }[] } };
    expect(t.ok).toBe(true);
    const n = t.output.projects.flatMap((x) => x.roots).find((x) => x.id === sessionId);
    return n && { branch: n.branch, prUrl: n.prUrl };
  };
  return { ...p, call, db, waitState, ws, run, events, remoteRef, treeNode, gh: fake.calls, sessionId };
}

/** "PR 1 đã merge vào base": một bản clone khác sửa cùng dòng `a.ts` rồi đẩy lên `main` của remote. */
const mergeOther = (root: string, bare: string) => {
  const other = path.join(root, `bản khác ${randomBytes(3).toString('hex')}`);
  git(root, 'clone', '-q', bare, other);
  fs.writeFileSync(path.join(other, 'a.ts'), 'export const a = 3;\n');
  git(other, 'commit', '-q', '-am', 'PR 1');
  git(other, 'push', '-q', 'origin', 'main');
};

describe('engine-host — git.pr sau commit → check → policy (T-10-11, F10 R5–R6)', () => {
  it('AC-10-03, AC-10-12 (engine), INV-06, INV-08: PR đẩy đúng checkedSha của policy; base tiến + xung đột → base_conflict + mục trong body, PR vẫn tạo', async () => {
    const s = await boot((cwd, p) => {
      fs.writeFileSync(path.join(cwd, 'a.ts'), 'export const a = 2;\n');
      mergeOther(p.root, p.bare ?? '');
    }, { remote: true });
    expect(await s.waitState(['succeeded', 'failed', 'waiting'])).toMatchObject({ state: 'succeeded' });
    const head = git(s.ws().path, 'rev-parse', 'HEAD');
    // INV-08: `checkedSha` lấy từ bước policy lõi chèn ngay trước pr; INV-06: push đúng sha đó.
    expect(s.run('policy')).toMatchObject({ state: 'passed', sha: head });
    const pr = s.run('pr');
    expect(pr?.state).toBe('passed');
    expect(JSON.parse(pr?.out ?? '{}')).toEqual({ kind: 'pr', url: PR_URL, pushedSha: head, baseStatus: { aheadBy: 1, conflicts: ['a.ts'] } });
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
    expect(git(s.ws().path, 'status', '--porcelain')).toBe('');
    // T-01-09, AC-01-13 (engine): cây mang branch của worktree và URL PR `https://` từ output git.pr.
    expect(await s.treeNode()).toEqual({ branch: s.ws().branch, prUrl: PR_URL });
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
  }, 120_000);
});
