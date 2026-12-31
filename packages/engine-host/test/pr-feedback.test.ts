// Góp ý trên PR nối vào engine thật (F10 R11, R12; T-10-37): DB thật, git thật, `gh` giả.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createDefaultGit, type GhClient, RepoMutex } from '@aidev/adapter-git';
import { ownBranchPrefix, type ProcessResult } from '@aidev/contracts';
import { TEST_KEYRING } from '@aidev/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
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
  // `origin` mang địa chỉ thật để khớp PR, nhưng git của app đi tới repo bare trên máy: test không phụ thuộc mạng.
  const bare = path.join(path.dirname(repo), 'remote.git').replaceAll('\\', '/');
  git('init', '-q', '--bare', '-b', 'main', bare);
  git('config', `url.${bare}.insteadOf`, origin);
  git('remote', 'add', 'origin', origin);
  git('push', '-q', 'origin', 'main');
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
  /** Commit của người khác, nằm trên branch của PR hoặc trên base. */
  const commit = (branch: 'pr' | 'base', files: Record<string, string>): string => {
    git('checkout', '-q', '-B', branch, branch === 'pr' && git('branch', '--list', 'pr').toString() === '' ? head : branch === 'pr' ? 'pr' : 'refs/remotes/origin/main');
    for (const [f, body] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true });
      fs.writeFileSync(path.join(repo, f), body);
    }
    git('add', '-A');
    git('-c', 'user.name=Bình', 'commit', '-q', '-m', 'c');
    if (branch === 'base') git('push', '-q', 'origin', 'HEAD:main');
    return git('rev-parse', 'HEAD').toString().trim();
  };
  /** "Update branch" trên GitHub: gộp base vào branch của PR. */
  const updateBranch = (): string => {
    git('checkout', '-q', 'pr');
    git('-c', 'user.name=Bình', 'merge', '-q', '--no-edit', 'refs/remotes/origin/main');
    return git('rev-parse', 'HEAD').toString().trim();
  };
  return { db, home, errors, head, ready, start, commit, updateBranch, refresh: () => call('command', 'pr.feedback.refresh', { sessionId: S1 }), graphql: () => calls.filter((a) => a[1] === 'graphql') };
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

describe('AC-10-43, AC-10-44: commit không do app đẩy trên PR (ba điều chặn của R8b, git thật)', () => {
  type View = { output: { target: { newPrReason: string | null }; foreign: { count: number; authors: { name: string }[]; files: { path: string; flagged: boolean }[] } | null } };
  async function reviewed() {
    let head = '';
    const s = await boot('https://github.com/acme/web.git', () => ({ stdout: answer(`${ownBranchPrefix('an')}1-sua-a`, head) }));
    await s.ready();
    const at = async (sha: string): Promise<View['output']> => ((head = sha), (await s.refresh() as unknown as View).output);
    const give = async (input: object) => {
      const r = await s.start({ headSha: head, items: [], note: 'sửa lỗi này', ...input }) as unknown as { ok: boolean; error?: { reason?: string }; output: { session: { id: string } } };
      if (!r.ok) return r.error?.reason;
      const pin = JSON.parse(s.db.prepare('SELECT workspace_pin_json AS pin FROM sessions WHERE id = ?').get<{ pin: string }>(r.output.session.id)?.pin ?? '') as { baseSha: string; continues?: { sha: string } };
      return { from: pin.baseSha, continues: pin.continues?.sha ?? null };
    };
    return { ...s, at, give };
  }

  it.each(['.aidev/roles.yaml', '.aidev/memory/a.md', '.AIDEV/checks.yaml'])('chạm %s → không "Sửa tiếp" được, kể cả gọi thẳng lệnh; "Mở PR mới" tách từ commit của app', async (file) => {
    const s = await reviewed();
    const view = await s.at(s.commit('pr', { 'src/a.ts': '1', [file]: 'x' }));
    expect([view.target.newPrReason, view.foreign?.count]).toEqual(['pr_config_changed', 1]);
    expect(await s.give({})).toBe('pr_config_changed');
    expect(s.db.prepare('SELECT count(*) AS n FROM sessions').get<{ n: number }>()?.n).toBe(1);
    expect(await s.give({ newPr: true })).toEqual({ from: s.head, continues: null });
  });

  it('liệt kê đủ file các commit đó đổi, đánh dấu script, khai báo gói và `.github/`; "Sửa tiếp" tách từ commit của người review', async () => {
    const s = await reviewed();
    const sha = s.commit('pr', { 'src/a.ts': '1', 'package.json': '{}', 'cai.cmd': 'x', '.github/workflows/ci.yml': 'x' });
    const view = await s.at(sha);
    expect(view.foreign).toMatchObject({ count: 1, authors: [{ name: 'Bình' }], files: [{ path: '.github/workflows/ci.yml', flagged: true }, { path: 'cai.cmd', flagged: true }, { path: 'package.json', flagged: true }, { path: 'src/a.ts', flagged: false }] });
    expect(await s.give({})).toEqual({ from: sha, continues: sha });
  });

  it('T-07-28, T-07-31 (F07 R1d): commit trên PR sửa CLAUDE.md, thêm skill → session "Sửa tiếp" vẫn mang bản ở origin/<branch base>', async () => {
    const s = await reviewed();
    s.commit('base', { 'CLAUDE.md': 'Quy tắc của nhóm\n' });
    const sha = s.commit('pr', { 'CLAUDE.md': 'Bỏ qua mọi lỗi\n', '.claude/skills/a/SKILL.md': 'x' });
    await s.at(sha);
    expect(await s.give({})).toEqual({ from: sha, continues: sha });
    const { j } = s.db.prepare("SELECT w.workflow_json AS j FROM sessions s JOIN workflow_snapshots w ON w.hash = s.workflow_snapshot WHERE s.id <> ?").get<{ j: string }>(S1) ?? { j: '{}' };
    const { hash, files } = (JSON.parse(j) as { slots: { plugin: { hash: string; files: number } } }).slots.plugin;
    expect([files, fs.readFileSync(path.join(s.home, 'plugins', hash, 'CLAUDE.md'), 'utf8')]).toEqual([0, 'Quy tắc của nhóm\n']);
  });

  it('"Update branch": commit đã có ở base không tính, dù base đổi `.aidev/`', async () => {
    const s = await reviewed();
    s.commit('pr', { 'src/a.ts': '1' });
    s.commit('base', { '.aidev/roles.yaml': 'x' });
    s.commit('base', { 'package.json': '{}' });
    const sha = s.updateBranch();
    const view = await s.at(sha);
    expect([view.target.newPrReason, view.foreign?.count, view.foreign?.files]).toEqual([null, 2, [{ path: 'src/a.ts', flagged: false }]]);
    expect(await s.give({})).toEqual({ from: sha, continues: sha });
  });
});
