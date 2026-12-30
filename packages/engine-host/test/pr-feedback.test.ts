// Góp ý trên PR nối vào engine thật (F10 R11, R12; T-10-37): DB thật, git thật, `gh` giả.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createDefaultGit, type GhClient, RepoMutex } from '@aidev/adapter-git';
import type { ProcessResult } from '@aidev/contracts';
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
const answer = () => JSON.stringify({ data: {
  rateLimit: { cost: 1, remaining: 4999, limit: 5000, resetAt: '2030-01-01T00:00:00Z' },
  repository: { pullRequest: {
    state: 'OPEN', isCrossRepository: false, headRefName: 'aidev/an/x', headRefOid: SHA, updatedAt: new Date().toISOString(), author: me, latestOpinionatedReviews: { nodes: [] },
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
  const home = tempHome();
  const errors: unknown[] = [];
  const calls: string[][] = [];
  const gh: GhClient = { run: (_cwd, args) => (calls.push([...args]), Promise.resolve({ outcome: 'exited', exitCode: 0, stdout: '', stderr: '', truncated: false, durationMs: 1, treeKill: 'job-object', ...reply() })) };
  const mutex = new RepoMutex();
  engine = startEngine({ aidevHome: home, keyring: TEST_KEYRING, dbFile: ':memory:', git: { ...createDefaultGit({ mutex, emptyHooksDir: path.join(home, 'hooks'), gh }), mutex, gh }, workflowsDir: null, onError: (e) => errors.push(e) });
  const { db } = engine.services;
  const call = (kind: string, name: string, input: unknown) => engine?.dispatch({ apiVersion: 1, id: 'x', kind, name, input } as never);
  const reg = await call('command', 'project.register', { path: repo }) as unknown as { output: { project: { id: string } } };
  db.exec(`INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('w', '{"workflow":{"schema":"aidev/workflow@1","id":"wf","title":"W","steps":[{"id":"pr","uses":"git.pr","with":{}}]}}', 1)`);
  db.prepare(`INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, request, params_json, state, workspace_pin_json, created_at, updated_at)
    VALUES (?, 1, ?, 'w', 't', 'sửa a', '{}', 'done', ?, 1, 1)`).run(S1, reg.output.project.id, JSON.stringify({ user: 'an', baseSha: 'b'.repeat(40), baseBranch: 'main', baseRef: 'origin/main', lfs: false, submodules: false, projectBase: true }));
  db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state, output_json) VALUES ('r1', ?, 'pr', 1, 1, 'passed', ?)").run(S1, JSON.stringify({ kind: 'pr', url: URL_7, pushedSha: SHA }));
  return { db, errors, refresh: () => call('command', 'pr.feedback.refresh', { sessionId: S1 }), graphql: () => calls.filter((a) => a[1] === 'graphql') };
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
