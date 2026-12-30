// Góp ý trên PR nối vào engine thật (F10 R11, R12; T-10-37): DB thật, git thật, `gh` giả.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createDefaultGit, type GhClient, RepoMutex } from '@aidev/adapter-git';
import { ownBranchPrefix, type ProcessResult } from '@aidev/contracts';
import { TEST_KEYRING } from '@aidev/kernel/testing';
import { afterEach, expect, it } from 'vitest';
import { type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

let engine: Engine | undefined;
afterEach(() => engine?.close());

const SHA = 'a'.repeat(40);
const S1 = '01J00000000000000000000001';
const URL_7 = 'https://github.com/acme/web/pull/7';
const SECRET = `ghp_${'a1B2'.repeat(9)}`;
const page = (nodes: unknown[] = []) => ({ pageInfo: { hasPreviousPage: false }, nodes });
const me = { __typename: 'User', login: 'an' };
const answer = (headRefName = 'aidev/an/x', headRefOid = SHA) => JSON.stringify({ data: {
  rateLimit: { cost: 1, remaining: 4999, limit: 5000, resetAt: '2030-01-01T00:00:00Z' },
  repository: { pullRequest: {
    state: 'OPEN', isCrossRepository: false, headRefName, headRefOid, updatedAt: new Date().toISOString(), author: me, latestOpinionatedReviews: { nodes: [] },
    reviews: page(), reviewThreads: page(),
    comments: page([{ id: 'c1', body: `Đổi tên hàm, khoá ${SECRET}`, createdAt: '2026-12-29T00:00:00Z', url: `${URL_7}#c1`, author: { __typename: 'User', login: 'binh' } }]),
  } },
} });

async function boot(origin: string, reply: () => Partial<ProcessResult>) {
  const repo = path.join(tempHome('aidev pr '), 'web');
  fs.mkdirSync(repo);
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=an', '-c', 'user.email=an@example.invalid', ...args], { cwd: repo });
  git('init', '-q', '-b', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'một');
  git('remote', 'add', 'origin', origin);
  const head = git('rev-parse', 'HEAD').toString().trim();
  const wfDir = tempHome('aidev wf ');
  fs.writeFileSync(path.join(wfDir, 'wf.yaml'), 'schema: aidev/workflow@1\nid: wf\ntitle: W\nworkspace: worktree\ninput: { request: required }\nsteps:\n  - { id: ok, uses: approval, with: { title: xem, show: [diff] } }\n');
  const home = tempHome();
  const errors: unknown[] = [];
  const calls: string[][] = [];
  const gh: GhClient = { run: (_cwd, args) => (calls.push([...args]), Promise.resolve({ outcome: 'exited', exitCode: 0, stdout: '', stderr: '', truncated: false, durationMs: 1, treeKill: 'job-object', ...(args[1] === 'graphql' ? reply() : { stdout: 'an\n' }) })) };
  const mutex = new RepoMutex();
  engine = startEngine({ aidevHome: home, keyring: TEST_KEYRING, dbFile: ':memory:', git: { ...createDefaultGit({ mutex, emptyHooksDir: path.join(home, 'hooks'), gh }), mutex, gh }, workflowsDir: wfDir, onError: (e) => errors.push(e) });
  const { db } = engine.services;
  const call = (kind: string, name: string, input: unknown) => engine?.dispatch({ apiVersion: 1, id: 'x', kind, name, input } as never);
  const reg = await call('command', 'project.register', { path: repo }) as unknown as { output: { project: { id: string } } };
  db.exec(`INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('w', '{"workflow":{"schema":"aidev/workflow@1","id":"wf","title":"W","steps":[{"id":"pr","uses":"git.pr","with":{}}]}}', 1)`);
  db.prepare(`INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, request, params_json, state, workspace_pin_json, created_at, updated_at)
    VALUES (?, 1, ?, 'w', 't', 'sửa a', '{}', 'done', ?, 1, 1)`).run(S1, reg.output.project.id, JSON.stringify({ user: 'an', baseSha: 'b'.repeat(40), baseBranch: 'main', baseRef: 'origin/main', lfs: false, submodules: false, projectBase: true }));
  db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state, output_json) VALUES ('r1', ?, 'pr', 1, 1, 'passed', ?)").run(S1, JSON.stringify({ kind: 'pr', url: URL_7, pushedSha: SHA }));
  /** PR có commit cuối là commit thật của repo, project đã tin cậy: giao sửa được. */
  const ready = async () => {
    const { project, trust } = (reg as unknown as { output: { project: { id: string }; trust: { configSha: string; commandsHash: string } } }).output;
    expect(await call('command', 'project.trust', { projectId: project.id, configSha: trust.configSha, commandsHash: trust.commandsHash })).toMatchObject({ ok: true });
    db.prepare("UPDATE step_runs SET output_json = ? WHERE id = 'r1'").run(JSON.stringify({ kind: 'pr', url: URL_7, pushedSha: head }));
    db.prepare("UPDATE sessions SET state = 'succeeded', budget_json = ? WHERE id = ?").run(JSON.stringify({ tokens: 400_000, turns: 30, minutes: null, decisions: { calls: 5, memoryCalls: 1 } }), S1);
  };
  const start = (input: object) => call('command', 'pr.feedback.start', { sessionId: S1, headSha: head, frameId: '0123456789abcdef', ...input });
  return { db, errors, head, ready, start, refresh: () => call('command', 'pr.feedback.refresh', { sessionId: S1 }), graphql: () => calls.filter((a) => a[1] === 'graphql') };
}

it('R11, R12: "Đọc lại" → một truy vấn tới đúng PR, góp ý vào DB đã che secret, nơi sửa tính theo branch của PR', async () => {
  const s = await boot('https://github.com/acme/web.git', () => ({ stdout: answer() }));
  const got = await s.refresh();
  expect(s.errors).toEqual([]);
  expect(got).toMatchObject({ ok: true, output: { prUrl: URL_7, request: 'sửa a', error: null, reading: { branch: 'aidev/an/x' }, foreign: null, target: { newPrReason: 'pr_not_own_branch', blockContinue: null, blockNewPr: null } } });
  expect(JSON.stringify(got)).toContain('Đổi tên hàm');
  expect(JSON.stringify([got, s.db.prepare('SELECT * FROM pr_watch').all()])).not.toContain(SECRET);
  expect(s.graphql()).toEqual([['api', 'graphql', '--hostname=github.com', '--input=-']]);
});

it('AC-10-37: `gh` chưa đăng nhập → vẫn trả màn, kèm đúng lý do', async () => {
  const s = await boot('https://github.com/acme/web.git', () => ({ exitCode: 4, stderr: 'gh auth login' }));
  expect(await s.refresh()).toMatchObject({ ok: true, output: { reading: null, error: 'not_logged_in' } });
});

it('AC-10-35: PR ở host khác `origin` → không gọi `gh`', async () => {
  const s = await boot('https://ghe.example.invalid/acme/web.git', () => ({ stdout: answer() }));
  expect(await s.refresh()).toMatchObject({ ok: true, output: { reading: null, error: 'host_unsupported' } });
  expect([s.graphql(), s.errors]).toEqual([[], []]);
});

it('AC-10-29 (engine): giao góp ý đã chọn → session tách từ commit cuối của PR, ghi đẩy tiếp vào PR đó, giữ budget của session gốc', async () => {
  const branch = `${ownBranchPrefix('an')}1-sua-a`;
  let head = '';
  const s = await boot('https://github.com/acme/web.git', () => ({ stdout: answer(branch, head) }));
  head = s.head;
  await s.ready();
  const view = await s.refresh() as unknown as { output: { target: unknown; entries: { item: { id: string; contentHash: string } }[] } };
  expect(view.output.target).toEqual({ newPrReason: null, blockContinue: null, blockNewPr: null });
  const items = view.output.entries.map(({ item: { id, contentHash } }) => ({ id, contentHash }));
  const made = await s.start({ items }) as unknown as { error?: unknown; output: { session: { id: string; parentId: string } } };
  expect(made.error).toBeUndefined();
  const fix = made.output.session.id;
  const row = s.db.prepare('SELECT parent_id AS parent, request, budget_json AS budget, workspace_pin_json AS pin FROM sessions WHERE id = ?').get<{ parent: string; request: string; budget: string; pin: string }>(fix);
  expect([row?.parent, JSON.parse(row?.budget ?? '')]).toEqual([S1, expect.objectContaining({ tokens: 400_000, turns: 30 })]);
  expect(JSON.parse(row?.pin ?? '')).toMatchObject({ baseSha: head, continues: { prUrl: URL_7, branch, sha: head } });
  expect(row?.request).toContain('Đổi tên hàm');
  expect(await s.start({ items })).toMatchObject({ ok: false, error: { code: 'conflict', reason: 'fix_running' } });
  expect(s.errors).toEqual([]);
});
