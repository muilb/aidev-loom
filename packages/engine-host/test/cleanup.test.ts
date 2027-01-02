// Dọn dẹp (T-10-13, F10 R9, AC-10-19) qua engine thật: git thật + remote bare, `gh` giả (Q8) trả trạng thái PR.
// `project.cleanupWorktrees` gỡ worktree của session cũ, branch giữ nguyên; `project.remoteBranches` chỉ branch của dev
// được chọn theo R9; `project.deleteRemoteBranches` xoá bằng `--force-with-lease` theo sha vừa liệt kê.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AuditKeyring, ProcessResult } from '@aidev/contracts';
import { type GhClient, type GitClient, type GitWorkspace, RepoMutex, createDefaultGit, markCreating } from '@aidev/adapter-git';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanupPort, type Engine, type EngineGit, sessionWorktreePort, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000;

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

/** `gh` giả (Q8): `pr list` trả danh sách PR cố định; lệnh khác lỗi. */
function fakeGh(prs: { headRefName: string; headRefOid?: string; state: string }[]): GhClient {
  const res = (exitCode: number, stdout = ''): ProcessResult => ({ outcome: 'exited', exitCode, stdout, stderr: '', durationMs: 1 }) as ProcessResult;
  return { run: async (_cwd, args) => (args[0] === 'pr' && args[1] === 'list' ? res(0, JSON.stringify(prs)) : res(1)) };
}

async function setup() {
  const root = tempHome('aidev dọn ');
  const repo = path.join(root, 'dự án');
  fs.mkdirSync(repo, { recursive: true });
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 'dev@example.invalid');
  git(repo, 'config', 'user.name', 'Dev');
  fs.writeFileSync(path.join(repo, 'a.txt'), '1\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'một');
  const base = git(repo, 'rev-parse', 'HEAD');
  const remote = path.join(root, 'remote.git');
  git(root, 'init', '-q', '--bare', '-b', 'main', remote);
  git(repo, 'remote', 'add', 'origin', remote);
  const branches = ['aidev/dev/1-merged', 'aidev/dev/2-open', 'aidev/dev/3-none-old', 'aidev/other/1-x'];
  git(repo, 'push', '-q', 'origin', 'main', ...branches.map((b) => `${base}:refs/heads/${b}`));
  const home = tempHome();
  const mutex = new RepoMutex();
  const gh = fakeGh([
    { headRefName: 'aidev/dev/1-merged', headRefOid: base, state: 'MERGED' },
    { headRefName: 'aidev/dev/2-open', state: 'OPEN' },
    { headRefName: 'aidev/other/1-x', state: 'MERGED' },
  ]);
  const { git: client, workspace } = createDefaultGit({ mutex, gh, emptyHooksDir: path.join(home, 'hooks') });
  const engineGit: EngineGit = { git: client, mutex, workspace, gh: null };
  let now = NOW;
  const engine = startEngine({ aidevHome: home, keyring: RING, dbFile: ':memory:', git: engineGit, now: () => now, workflowsDir: null });
  engines.push(engine);
  let seq = 0;
  const call = async (kind: 'query' | 'command', name: string, input: unknown) =>
    (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as { ok: boolean; output?: never; error?: { code: string; reason?: string } };
  const reg = await call('command', 'project.register', { path: repo });
  if (!reg.ok) throw new Error(`register: ${JSON.stringify(reg.error)}`);
  const projectId = (reg.output as unknown as { project: { id: string } }).project.id;
  now = NOW;
  return { root, repo, remote, base, home, engine, call, projectId, client, workspace, setNow: (v: number) => (now = v) };
}

function addSession(e: Engine, projectId: string, n: number, ws: { path: string; branch: string; baseSha: string }, endedAt: number | null) {
  const db = e.services.db;
  db.prepare('INSERT OR IGNORE INTO workflow_snapshots (hash, workflow_json, created_at) VALUES (?, ?, ?)').run('h', '{}', 1);
  const info = { ...ws, baseBranch: 'main', baseRef: 'origin/main', lfs: false, submodules: false };
  db.prepare(`INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, params_json, state, created_at, updated_at, ended_at, workspace_json)
      VALUES (?, ?, ?, 'h', 't', '{}', ?, 1, 1, ?, ?)`)
    .run(`01JF00000000000000000000${String(n).padStart(2, '0')}`, n, projectId, endedAt === null ? 'running' : 'succeeded', endedAt, JSON.stringify(info));
}

describe('engine-host dọn dẹp (T-10-13, git thật + remote bare + gh giả)', () => {
  it('AC-10-19: cleanupWorktrees gỡ worktree của session kết thúc quá N ngày, branch giữ nguyên', async () => {
    const s = await setup();
    const wt = path.join(s.home, 'worktrees', 'cũ');
    await s.workspace.addWorktree({ repo: s.repo, path: wt, branch: 'aidev/dev/9-cu', startSha: s.base });
    addSession(s.engine, s.projectId, 1, { path: wt, branch: 'aidev/dev/9-cu', baseSha: s.base }, NOW - 40 * DAY);
    const dry = await s.call('command', 'project.cleanupWorktrees', { projectId: s.projectId, olderThanDays: 30, dryRun: true });
    expect(dry).toMatchObject({ ok: true, output: { dryRun: true, items: [{ path: wt, removed: false }], truncated: false } });
    expect(fs.existsSync(wt)).toBe(true);
    const run = await s.call('command', 'project.cleanupWorktrees', { projectId: s.projectId, olderThanDays: 30, dryRun: false });
    expect(run).toMatchObject({ ok: true, output: { items: [{ path: wt, removed: true }] } });
    expect(fs.existsSync(wt)).toBe(false);
    expect(git(s.repo, 'branch', '--list', 'aidev/dev/9-cu')).toContain('aidev/dev/9-cu');
    // Thư mục đã mất → không liệt kê lại.
    expect(await s.call('command', 'project.cleanupWorktrees', { projectId: s.projectId, olderThanDays: 30, dryRun: true })).toMatchObject({ output: { items: [] } });
  }, 120_000);

  it('INV-07: session dừng giữa lượt agent, ảnh chụp còn trong DB → engine mở lại so và đặt lại config trước, rồi mới dọn worktree', async () => {
    const s = await setup();
    const file = path.join(s.home, 'engine.db');
    const port = sessionWorktreePort({ git: s.client, workspace: s.workspace, aidevHome: s.home });
    const open = async () => {
      const e = startEngine({ aidevHome: s.home, keyring: RING, dbFile: file, git: { git: s.client, mutex: new RepoMutex(), workspace: s.workspace, gh: null }, now: () => NOW, workflowsDir: null });
      engines.push(e);
      const call = async (name: string, input: unknown) => (await e.dispatch({ apiVersion: 1, id: 'c', kind: 'command', name, input } as never)) as { ok: boolean; output?: never };
      return { e, call };
    };
    const one = await open();
    const reg = await one.call('project.register', { path: s.repo });
    const projectId = (reg.output as unknown as { project: { id: string } }).project.id;
    const config = path.join(s.repo, '.git', 'config');
    const text = fs.readFileSync(config, 'utf8');
    const wts = [];
    for (const n of [1, 2]) {
      const wt = path.join(s.home, 'worktrees', `dở ${n}`);
      const { gitDir } = await s.workspace.addWorktree({ repo: s.repo, path: wt, branch: `aidev/dev/${n}-do`, startSha: s.base });
      const gitConfig = await port.captureConfig({ path: wt, gitDir });
      await port.enforceConfig({ path: wt, gitDir, snapshot: gitConfig });
      addSession(one.e, projectId, n, { path: wt, branch: `aidev/dev/${n}-do`, baseSha: s.base, ...{ gitDir, gitConfig } }, NOW - 40 * DAY);
      wts.push({ wt, gitDir });
    }
    one.e.close();
    git(s.repo, 'config', 'core.hooksPath', '/x');
    fs.writeFileSync(path.join(wts[1]?.gitDir ?? '', 'config.worktree'), '[core\n');
    const two = await open();
    const run = await two.call('project.cleanupWorktrees', { projectId, olderThanDays: 30, dryRun: false });
    expect(fs.readFileSync(config, 'utf8').trim()).toBe(text.trim());
    const items = (run.output as unknown as { items: { path: string; removed: boolean; error?: string }[] }).items;
    // `config.worktree` lúc chụp chưa có: file hỏng mới xuất hiện được xoá, nên cả hai đều gỡ được.
    expect(items.map((i) => [i.path, i.removed, i.error])).toEqual(wts.map((w) => [w.wt, true, undefined]));
    const left = two.e.services.db.prepare("SELECT count(*) AS n FROM sessions WHERE json_type(workspace_json, '$.gitConfig') IS NOT NULL").get<{ n: number }>();
    expect(left?.n).toBe(0);
  }, 120_000);

  it('AC-10-19: remoteBranches chỉ branch của dev được chọn theo R9; deleteRemoteBranches kiểm lại và chỉ xoá branch đó', async () => {
    const s = await setup();
    addSession(s.engine, s.projectId, 3, { path: path.join(s.home, 'mất'), branch: 'aidev/dev/3-none-old', baseSha: s.base }, NOW - 40 * DAY);
    const listed = await s.call('query', 'project.remoteBranches', { projectId: s.projectId });
    expect(listed.ok).toBe(true);
    const out = listed.output as unknown as { user: string; items: { branch: string; sha: string; pr: string }[] };
    expect(out.user).toBe('dev');
    expect(out.items.map((i) => [i.branch, i.pr, i.sha])).toEqual([
      ['aidev/dev/1-merged', 'merged', s.base],
      ['aidev/dev/3-none-old', 'none', s.base],
    ]);

    const other = await s.call('command', 'project.deleteRemoteBranches', { projectId: s.projectId, branches: ['aidev/other/1-x'] });
    expect(other).toMatchObject({ ok: false, error: { code: 'invalid_input', reason: 'namespace_violation' } });

    const del = await s.call('command', 'project.deleteRemoteBranches', {
      projectId: s.projectId,
      branches: ['aidev/dev/1-merged', 'aidev/dev/2-open', 'aidev/dev/3-none-old'],
    });
    expect(del).toMatchObject({
      ok: true,
      output: { deleted: ['aidev/dev/1-merged', 'aidev/dev/3-none-old'], failed: [{ branch: 'aidev/dev/2-open', error: 'pr_open' }] },
    });
    const heads = git(s.remote, 'for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n').sort();
    expect(heads).toEqual(['aidev/dev/2-open', 'aidev/other/1-x', 'main']);
  }, 120_000);

  it('T-10-76, AC-10-19: đẩy thêm commit lên branch session sau khi PR gộp → không hiện, không xoá được, dù session kết thúc đã lâu', async () => {
    const s = await setup();
    const branch = 'aidev/dev/1-merged';
    addSession(s.engine, s.projectId, 1, { path: path.join(s.home, 'mất'), branch, baseSha: s.base }, NOW - 40 * DAY);
    const list = async () => ((await s.call('query', 'project.remoteBranches', { projectId: s.projectId })).output as unknown as { items: { branch: string }[] }).items.map((i) => i.branch);
    expect(await list()).toEqual([branch]);

    git(s.repo, 'commit', '-q', '--allow-empty', '-m', 'thêm sau khi gộp');
    git(s.repo, 'push', '-q', 'origin', `HEAD:refs/heads/${branch}`);
    expect(await list()).toEqual([]);
    expect(await s.call('command', 'project.deleteRemoteBranches', { projectId: s.projectId, branches: [branch] })).toMatchObject({ ok: true, output: { deleted: [], failed: [{ branch, error: 'pr_unknown' }] } });
    expect(git(s.remote, 'rev-parse', `refs/heads/${branch}`)).toBe(git(s.repo, 'rev-parse', 'HEAD'));
  }, 120_000);

  it('AC-10-71, F10 R9: nơi đẩy lên của origin đổi sang repo khác → không xoá gì ở repo nào, lý do remote_changed; trả lại thì xoá được', async () => {
    const s = await setup();
    const other = path.join(s.root, 'khac.git');
    git(s.root, 'init', '-q', '--bare', '-b', 'main', other);
    git(s.repo, 'push', '-q', other, `${s.base}:refs/heads/aidev/dev/1-merged`);
    git(s.repo, 'config', 'remote.origin.pushurl', other);
    const heads = (bare: string) => git(bare, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/aidev/dev/1-merged');
    const del = () => s.call('command', 'project.deleteRemoteBranches', { projectId: s.projectId, branches: ['aidev/dev/1-merged'] });
    const blocked = await del();
    expect(blocked).toMatchObject({ ok: false, error: { code: 'conflict', reason: 'remote_changed' } });
    expect([heads(s.remote), heads(other)]).toEqual(['aidev/dev/1-merged', 'aidev/dev/1-merged']);
    git(s.repo, 'config', '--unset', 'remote.origin.pushurl');
    expect(await del()).toMatchObject({ ok: true, output: { deleted: ['aidev/dev/1-merged'] } });
    expect([heads(s.remote), heads(other)]).toEqual(['', 'aidev/dev/1-merged']);
  }, 120_000);

  it('T-10-44: thư mục tạo dở của session không còn trong dữ liệu hiện trong danh sách; có file lạ thì để nguyên, dọn file rồi thì gỡ được', async () => {
    const s = await setup();
    const sessionId = '01JF0000000000000000000044';
    const wt = path.join(s.home, 'worktrees', sessionId);
    const branch = 'aidev/dev/44-do';
    fs.mkdirSync(path.dirname(wt), { recursive: true });
    await markCreating({ repo: s.repo, path: wt, sessionId, branch, startSha: s.base });
    await s.workspace.addWorktree({ repo: s.repo, path: wt, branch, startSha: s.base });
    fs.writeFileSync(path.join(wt, 'ghi chú.md'), 'của tôi');
    const run = (dryRun: boolean) => s.call('command', 'project.cleanupWorktrees', { projectId: s.projectId, olderThanDays: 30, dryRun });
    expect(await run(true)).toMatchObject({ ok: true, output: { items: [{ path: wt, branch, unfinished: 'session_gone', removed: false }] } });
    expect(await run(false)).toMatchObject({ ok: true, output: { items: [{ removed: false, foreign: { reason: 'file', path: 'ghi chú.md' } }] } });
    expect(fs.readFileSync(path.join(wt, 'ghi chú.md'), 'utf8')).toBe('của tôi');
    fs.rmSync(path.join(wt, 'ghi chú.md'));
    expect(await run(false)).toMatchObject({ ok: true, output: { items: [{ removed: true }] } });
    expect([fs.existsSync(wt), fs.existsSync(`${wt}.creating`), git(s.repo, 'branch', '--list', branch)]).toEqual([false, false, '']);
    expect(await run(true)).toMatchObject({ ok: true, output: { items: [] } });
  }, 120_000);

  it('T-10-44: thư mục đã xoá mà git còn giữ branch → vẫn trong danh sách và gỡ nốt được; chỉ còn dấu thì không liệt kê', async () => {
    const s = await setup();
    const [sessionId, branch] = ['01JF0000000000000000000045', 'aidev/dev/45-do'];
    const wt = path.join(s.home, 'worktrees', sessionId);
    fs.mkdirSync(path.dirname(wt), { recursive: true });
    await markCreating({ repo: s.repo, path: wt, sessionId, branch, startSha: s.base });
    const run = (dryRun: boolean) => s.call('command', 'project.cleanupWorktrees', { projectId: s.projectId, olderThanDays: 30, dryRun });
    expect(await run(true)).toMatchObject({ ok: true, output: { items: [] } });
    git(s.repo, 'branch', branch, s.base);
    expect(await run(true)).toMatchObject({ ok: true, output: { items: [{ path: wt, branch, sizeBytes: null, unfinished: 'session_gone' }] } });
    expect(await run(false)).toMatchObject({ ok: true, output: { items: [{ removed: true }] } });
    expect([fs.existsSync(`${wt}.creating`), git(s.repo, 'branch', '--list', branch)]).toEqual([false, '']);
  }, 120_000);

  it('F10 R9, R18: không xác định được commit PR nào còn cần → worktree vẫn gỡ xong, không bỏ ref nào, lỗi được báo', async () => {
    const dropped: unknown[] = [];
    const errors: unknown[] = [];
    const workspace = { ...({} as GitWorkspace), removeWorktree: async () => undefined, dropPrHeads: async (r: unknown) => void dropped.push(r) };
    const boom = new Error('dòng session hỏng');
    const port = cleanupPort({ git: {} as GitClient, workspace, gh: null, prHeads: () => { throw boom; }, onError: (e) => errors.push(e) });
    await port.removeWorktree({ repo: 'r', path: 'p' });
    expect([dropped, errors]).toEqual([[], [boom]]);
  });

  it('review #250: cổng xoá theo sha mong đợi — branch đã tiến sau khi liệt kê không bị xoá (branch_moved)', async () => {
    const s = await setup();
    const port = cleanupPort({ git: s.client, workspace: s.workspace, gh: null, prHeads: () => new Set() });
    const [first] = await port.listRemoteBranches({ repo: s.repo, user: 'dev' });
    expect(first?.branch).toBe('aidev/dev/1-merged');
    fs.writeFileSync(path.join(s.repo, 'b.txt'), 'b\n');
    git(s.repo, 'add', '-A');
    git(s.repo, 'commit', '-q', '-m', 'tiến');
    git(s.repo, 'push', '-q', 'origin', 'HEAD:refs/heads/aidev/dev/1-merged');
    const res = await port.deleteRemoteBranches({ repo: s.repo, user: 'dev', branches: ['aidev/dev/1-merged'], expectedShas: { 'aidev/dev/1-merged': first?.sha ?? '' } });
    expect(res).toEqual({ deleted: [], failed: [{ branch: 'aidev/dev/1-merged', error: 'branch_moved' }] });
    expect(git(s.remote, 'rev-parse', 'refs/heads/aidev/dev/1-merged')).toBe(git(s.repo, 'rev-parse', 'HEAD'));
    expect(await port.worktreeSize(path.join(s.root, 'không có'))).toEqual({ exists: false, sizeBytes: null });
    expect((await port.worktreeSize(s.repo)).exists).toBe(true);
  }, 120_000);
});
