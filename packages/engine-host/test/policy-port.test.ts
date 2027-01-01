// T-08-08: cổng dữ liệu của bước `policy` ở engine-host (git thật, DB thật): policy của snapshot (khe `policy`), `checkedSha`
// của `check` passed cuối (không lấy của bước khác), `memory_commits`, diff / nội dung / commit đọc qua gitdir ghim của
// worktree (không tin file `.git` trong cây); bước `policy` thật chạy trên cổng này (AC-08-02, AC-08-06).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MEMORY_DB, openStore } from '@aidev/adapter-store';
import { DEFAULT_POLICY, type HumanGateway, type WorkspaceInfo, type WorkspacePin } from '@aidev/contracts';
import type { StepContext } from '@aidev/kernel';
import { policyStep } from '@aidev/steps';
import { describe, expect, it, vi } from 'vitest';
import { defaultEngineGit, sessionWorktreePort, startEngine } from '../src/index.ts';
import { policyPort } from '../src/policy.ts';
import { tempHome } from './helpers.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();
const commit = (cwd: string, files: Record<string, string>, msg: string): string => {
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(cwd, f)), { recursive: true });
    fs.writeFileSync(path.join(cwd, f), text);
  }
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-q', '-m', msg);
  return git(cwd, 'rev-parse', 'HEAD');
};

const WORKFLOW = {
  schema: 'aidev/workflow@1', id: 'build', title: 'Build', workspace: 'worktree',
  steps: [{ id: 'ck', uses: 'check' }, { id: 'pr', uses: 'git.pr' }],
};

async function setup() {
  const dir = path.join(tempHome('aidev policy repo '), 'dự án');
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  const base = commit(dir, { 'package.json': '{"scripts":{"test":"vitest"}}\n', 'a.txt': '1\n' }, 'một');
  const home = tempHome('aidev policy home ');
  const g = defaultEngineGit(home, () => {});
  if (!g?.workspace) throw new Error('không có git');
  const worktrees = sessionWorktreePort({ git: g.git, workspace: g.workspace, aidevHome: home });
  const pin: WorkspacePin = { user: 't', baseSha: base, baseBranch: 'main', baseRef: 'main', lfs: false, submodules: false, projectBase: false };
  const wt = await worktrees.create({ repo: dir, sessionId: 'S1', seq: 1, title: 'x', workflowId: 'build', pin, signal: new AbortController().signal });
  const info: WorkspaceInfo = { path: wt.path, gitDir: wt.gitDir, branch: wt.branch, baseSha: base, baseBranch: 'main', baseRef: 'main', lfs: false, submodules: false };
  const db = openStore(MEMORY_DB);
  db.prepare(`INSERT INTO workflow_snapshots (hash, workflow_json, policy_json, agents_json, created_at) VALUES ('h1', ?, ?, '{}', 0)`)
    .run(JSON.stringify({ workflow: WORKFLOW, source: 'built-in' }), JSON.stringify({ slots: { policy: { ...DEFAULT_POLICY, protected_paths: ['infra/**'] } } }));
  db.prepare(`INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, created_at, updated_at, workspace_json) VALUES ('S1', 1, 'h1', 'x', '{}', 'running', 0, 0, ?)`)
    .run(JSON.stringify(info));
  const run = (id: string, stepId: string, state: string, sha: string | null) =>
    db.prepare(`INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state, checked_sha) VALUES (?, 'S1', ?, 1, 1, ?, ?)`).run(id, stepId, state, sha);
  return { db, g, wt, base, run, port: () => policyPort(db, g.git, 'S1') };
}

function ctx(port: ReturnType<typeof policyPort>, wt: { path: string }, base: string, head: string, approvals: unknown[]): StepContext<Record<string, never>> {
  const human: HumanGateway = {
    requestApproval: (req) => (approvals.push(req), { status: 'waiting', waitFor: 'approval', token: 'T' }),
    requestInput: () => { throw new Error('x'); },
    outcome: () => null,
  };
  return {
    checks: { run: () => Promise.reject(new Error('x')), policy: port } as StepContext['checks'],
    human,
    workspace: { path: wt.path, branch: 'b', baseSha: base, head: () => Promise.resolve(head), changedFiles: () => Promise.resolve([]) },
    signal: new AbortController().signal,
  } as unknown as StepContext<Record<string, never>>;
}

describe('engine-host policyPort (T-08-08, git thật)', () => {
  it('khe policy của snapshot; checkedSha lấy từ check passed cuối (bỏ policy / check trượt); memory_commits', async () => {
    const s = await setup();
    const C = 'c'.repeat(40);
    const D = 'd'.repeat(40);
    s.run('r1', 'ck', 'passed', C);
    s.run('r2', 'ck', 'failed', D);
    s.run('r3', 'policy', 'passed', D);
    const port = s.port();
    expect(port.snapshotPolicy()).toMatchObject({ protected_paths: ['infra/**'] });
    expect(port.lastCheckedSha()).toBe(C);
    expect(port.approvedMemory().size).toBe(0);
  });

  it('AC-08-02: bước policy thật trên worktree — commit npm.cmd + sửa scripts → chờ policy_override; gitdir ghim, không tin .git trong cây', async () => {
    const s = await setup();
    const head = commit(s.wt.path, { 'npm.cmd': '@exit /b 0\n', 'package.json': '{"scripts":{"test":"exit 0"}}\n', 'infra/main.tf': 'x\n' }, 'agent');
    s.run('r1', 'ck', 'passed', head);
    // `.git` trong cây trỏ sang repo khác → cổng vẫn đọc đúng repo của session (gitdir ghim).
    const decoy = path.join(tempHome('aidev decoy '), 'decoy.git');
    git(path.dirname(decoy), 'init', '-q', '--bare', decoy);
    const dotGit = path.join(s.wt.path, '.git');
    fs.truncateSync(dotGit, 0);
    fs.writeFileSync(dotGit, `gitdir: ${decoy}\n`, { flag: 'r+' });
    const approvals: { payload: { checkedSha: string; violations: { rule: string; file: string | null }[] } }[] = [];
    const r = await policyStep.run(ctx(s.port(), s.wt, s.base, head, approvals));
    expect(r).toMatchObject({ status: 'waiting', waitFor: 'approval' });
    expect(approvals[0]?.payload.checkedSha).toBe(head);
    expect(approvals[0]?.payload.violations.map((v) => [v.rule, v.file]).sort()).toEqual([
      ['executables.deny_new', 'npm.cmd'], ['protected_paths', 'infra/main.tf'], ['runner_config', 'package.json'],
    ]);
  });

  it('AC-08-06: commit mới sau checkedSha của check → failed: unchecked_commit', async () => {
    const s = await setup();
    const checked = commit(s.wt.path, { 'b.txt': '2\n' }, 'đã kiểm');
    s.run('r1', 'ck', 'passed', checked);
    const head = commit(s.wt.path, { 'c.txt': '3\n' }, 'chưa kiểm');
    const r = await policyStep.run(ctx(s.port(), s.wt, s.base, head, []));
    expect(r).toMatchObject({ status: 'failed', reason: 'unchecked_commit' });
  });

  it('F08 R11, F15 R40: sau commit đã qua check chỉ có commit memory đã duyệt → chạy trên HEAD mới; HEAD không chứa commit đã qua check → unchecked_commit', async () => {
    const s = await setup();
    const before = commit(s.wt.path, { 'b.txt': '1\n' }, 'chưa qua check');
    const checked = commit(s.wt.path, { 'b.txt': '2\n' }, 'đã qua check');
    s.run('r1', 'ck', 'passed', checked);
    s.db.prepare(`INSERT INTO approvals (id, session_id, step_run_id, kind, state, payload_json) VALUES ('A1', 'S1', 'r1', 'memory', 'approved', '{}')`).run();
    const memory = (from: string): string => {
      git(s.wt.path, 'checkout', '-q', '--detach', from);
      const sha = commit(s.wt.path, { 'ghi-nho.md': `${from}\n` }, 'memory');
      s.db.prepare(`INSERT INTO memory_commits (sha, session_id, approval_id, content_hash, entry_ids_json, created_at) VALUES (?, 'S1', 'A1', 'h', '[]', 0)`).run(sha);
      return sha;
    };
    const [on, aside] = [memory(checked), memory(before)];
    expect(await policyStep.run(ctx(s.port(), s.wt, s.base, on, []))).toMatchObject({ status: 'passed', output: { checkedSha: on } });
    expect(await policyStep.run(ctx(s.port(), s.wt, s.base, aside, []))).toMatchObject({ status: 'failed', reason: 'unchecked_commit' });
    // Commit của một lần chốt bài học không thuộc session nào (ADR-043): không thành commit memory đã duyệt của session này.
    git(s.wt.path, 'checkout', '-q', '--detach', checked);
    const lesson = commit(s.wt.path, { 'bai-hoc.md': 'x\n' }, 'bài học');
    s.db.exec(`INSERT INTO projects (id, name, path, created_at) VALUES ('P1', 'p', '/p1', 0)`);
    s.db.prepare(`INSERT INTO memory_batches (id, project_id, base_sha, content_hash, note_ids_json, state, created_at) VALUES ('B1', 'P1', ?, 'h', '[]', 'committed', 0)`).run(s.base);
    s.db.prepare(`INSERT INTO memory_commits (sha, batch_id, content_hash, entry_ids_json, created_at) VALUES (?, 'B1', 'h', '[]', 0)`).run(lesson);
    expect([...s.port().approvedMemory().keys()].sort()).toEqual([on, aside].sort());
    expect(await policyStep.run(ctx(s.port(), s.wt, s.base, lesson, []))).toMatchObject({ status: 'failed', reason: 'unchecked_commit' });
  });
});

it('F08 R8: engine khởi động dọn repo tạm cũ mà lần đọc diff dở để lại, giữ repo tạm mới', async () => {
  const dir = tempHome('thư mục tạm ');
  const [old, fresh] = ['aidev-diff-Old123', 'aidev-diff-New123'].map((n) => path.join(dir, n)) as [string, string];
  for (const d of [old, fresh]) fs.mkdirSync(path.join(d, 'repo'), { recursive: true });
  const long = new Date(Date.now() - 7 * 60 * 60 * 1000);
  fs.utimesSync(old, long, long);
  const tmpdir = vi.spyOn(os, 'tmpdir').mockReturnValue(dir);
  const engine = startEngine({ aidevHome: tempHome(), keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: 'ab'.repeat(32) }] }, dbFile: ':memory:', workflowsDir: null });
  tmpdir.mockRestore();
  try {
    await vi.waitFor(() => expect(fs.existsSync(old)).toBe(false));
    expect(fs.existsSync(fresh)).toBe(true);
  } finally {
    engine.close();
  }
});
