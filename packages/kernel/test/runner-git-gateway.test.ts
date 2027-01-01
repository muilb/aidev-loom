// T-10-09 (F10 R4–R6; 02 §4): `ctx.git` của session có worktree — trailer `AI-Agent` từ step run có ghi file kể từ commit
// trước, `Aidev-Workflow` = id@hash8 snapshot, `baseStatus` theo HEAD, `pushAndPr` chỉ push `checkedSha` (INV-06 một
// phần) kèm mục nguồn gốc + xung đột base, event `pushed` / `pr_created` / `base_conflict`. Port git giả; git thật ở
// `engine-host/test/session-git.test.ts`.
import { WorkflowSchema, type BaseStatus, type GitPrOutput, type GitTrailer, type SessionDetail, type Workflow, type WorkspacePin } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { GitGatewayError, type SessionGitPort, type StepContext, type StepType } from '../src/runner/index.ts';
import type { SessionWorktreePort } from '../src/session/index.ts';
import { prContent } from '../src/session/git-view.ts';
import { type ChatHarness, chatHarness } from './helpers/chat-harness.ts';
import { TEST_AGENT_STEP } from './helpers/fake-agent.ts';
import { PROJECT_ID } from './helpers/runtime-stub.ts';

const BASE = 'b'.repeat(40);
const C1 = '1'.repeat(40);
const WT = 'D:/aidev-home/worktrees/x';
const GIT_DIR = 'C:/repo/web-shop/.git/worktrees/x';
const PIN: WorkspacePin = { user: 'le-ba-mui', baseSha: BASE, baseBranch: 'main', baseRef: 'origin/main', lfs: true, submodules: false, projectBase: true };

const flow = (steps: unknown[]): Workflow =>
  WorkflowSchema.parse({ schema: 'aidev/workflow@1', id: 'build', title: 'Build', workspace: 'worktree', input: { request: 'required' }, steps });
const agent = (id: string, role: string) => ({ id, uses: 'agent', with: { role, profile: 'workspace-write', prompt: 'làm' } });

/** Agent ghi file theo vai trò: `reader` không ghi (`filesChanged` rỗng). */
const AGENT: StepType = {
  ...TEST_AGENT_STEP,
  async run(ctx) {
    const r = await TEST_AGENT_STEP.run(ctx);
    const role = (ctx.config as { role: string }).role;
    return r.status === 'passed' ? { ...r, output: { ...(r.output as object), filesChanged: role === 'reader' ? [] : ['a.ts'] } } : r;
  },
};

interface Seen {
  commits: string[];
  base: (BaseStatus | null)[];
  pr: GitPrOutput[];
  errors: unknown[];
}
function testSteps(seen: Seen): StepType[] {
  const step = (id: string, run: (ctx: StepContext) => Promise<unknown>): StepType => ({
    id, parseConfig: (raw) => raw ?? {}, defaults: { timeoutMin: 5, resumable: true, writes: true, recordHead: id === 'git.commit' },
    async run(ctx) {
      try {
        return { status: 'passed', output: await run(ctx) };
      } catch (err) {
        seen.errors.push(err);
        return { status: 'failed', reason: 'workspace_error', findings: [] };
      }
    },
  });
  return [
    step('git.commit', async (ctx) => {
      const r = await ctx.git.commit('feat: x');
      if (r.sha) seen.commits.push(r.sha);
      return { sha: r.sha, empty: r.sha === null };
    }),
    step('check', async (ctx) => {
      seen.base.push((await ctx.git.baseStatus()) as BaseStatus | null);
      return { checkedSha: await ctx.workspace?.head(), results: [{ name: 'lint', status: 'pass' }] };
    }),
    // Bước `policy` lõi chèn trước `git.pr` (T-08-08): bản giả pass với HEAD hiện tại.
    step('policy', async (ctx) => ({ checkedSha: await ctx.workspace?.head(), violations: [], overridden: false })),
    step('git.pr', async (ctx) => {
      const out = (await ctx.git.pushAndPr()) as GitPrOutput;
      seen.pr.push(out);
      return out;
    }),
  ];
}

function worktrees(head: () => string): SessionWorktreePort {
  return {
    create: (req) => Promise.resolve({ path: WT, branch: `aidev/le-ba-mui/${req.seq}-them`, headSha: req.pin.baseSha, gitDir: GIT_DIR, durationMs: 1 }),
    readHead: () => Promise.resolve(head()),
    changedFiles: () => Promise.resolve([]),
    captureConfig: (r) => Promise.resolve({ worktree: r.path, salt: '0'.repeat(32), files: [], modulesDirs: [] }),
    enforceConfig: () => Promise.resolve({ changes: [] }),
  };
}

interface GitScript {
  identity?: { name: string; email: string } | null;
  base?: BaseStatus | null;
  remote?: boolean;
  /** Lý do không đẩy tiếp được vào PR cũ. */
  refuse?: () => string | undefined;
  /** Mô tả PR trên GitHub; vắng = `gh` lỗi. */
  prText?: { body: string };
  /** Kết quả tạo PR; vắng = `gh` tạo được. */
  made?: Awaited<ReturnType<SessionGitPort['createPr']>>;
}
function gitPort(o: GitScript = {}) {
  const calls: { op: string; req: Record<string, unknown> }[] = [];
  let n = 0;
  const port: SessionGitPort = {
    appVersion: '2.0.0-test',
    identity: (r) => (calls.push({ op: 'identity', req: { ...r } }), Promise.resolve(o.identity === undefined ? { name: 'Dev', email: 'd@x.invalid' } : o.identity)),
    commit: ({ signal: _s, ...req }) => (calls.push({ op: 'commit', req }), Promise.resolve({ sha: String(++n).repeat(40) })),
    baseStatus: ({ signal: _s, ...req }) => (calls.push({ op: 'baseStatus', req }), Promise.resolve(o.base ?? null)),
    push: ({ signal: _s, ...req }) => (calls.push({ op: 'push', req }), Promise.resolve(o.remote ?? true)),
    pushContinued: ({ signal: _s, ...req }) => (calls.push({ op: 'pushContinued', req }), o.refuse?.() ? Promise.reject(Object.assign(new Error('PR đã đổi'), { code: 'workspace_error', reason: o.refuse() })) : Promise.resolve()),
    readPrBody: () => (o.prText ? Promise.resolve(o.prText.body) : Promise.reject(new Error('gh lỗi'))),
    writePrBody: ({ body }) => (o.prText ? ((o.prText.body = body), Promise.resolve()) : Promise.reject(new Error('gh lỗi'))),
    createPr: ({ signal: _s, ...req }) => (calls.push({ op: 'createPr', req }), Promise.resolve(o.made ?? { kind: 'pr', url: 'https://example.invalid/pr/1' })),
  };
  return { port, calls };
}

let h: ChatHarness | undefined;
afterEach(() => {
  h?.dispose();
  h = undefined;
});

function setup(steps: unknown[], o: GitScript & { head?: () => string; pin?: WorkspacePin; pr?: unknown } = {}) {
  const seen: Seen = { commits: [], base: [], pr: [], errors: [] };
  const git = gitPort(o);
  h = chatHarness({
    workflows: [flow(steps)],
    projectGate: { check: () => Promise.resolve(null), pin: () => Promise.resolve({ blocked: null, pin: o.pin ?? PIN }) },
    worktrees: worktrees(o.head ?? (() => C1)),
    sessionGit: git.port,
    ...(o.pr === undefined ? {} : { snapshotSlots: [{ key: 'pr' as const, build: () => Promise.resolve(o.pr) }] }),
    agentStep: AGENT,
    extraSteps: testSteps(seen),
    resolve: (role) => ({ ok: true, ref: { provider: 'fake', model: role === 'fixer' ? 'fake-small' : role === 'reader' ? 'fake-mini' : 'fake-large' }, skipped: [], rest: [] }),
  });
  return { h, seen, git };
}
const create = async (c: ChatHarness) =>
  (await c.call<{ session: SessionDetail }>('session.create', { workflowId: 'build', projectId: PROJECT_ID, request: 'Thêm validate' })).session;
const trailersOf = (calls: { op: string; req: Record<string, unknown> }[]) =>
  calls.filter((c) => c.op === 'commit').map((c) => c.req['trailers'] as GitTrailer[]);
const snapshotOf = (c: ChatHarness, id: string) =>
  c.db.prepare('SELECT workflow_snapshot AS s FROM sessions WHERE id = ?').get<{ s: string }>(id)?.s ?? '';

describe('kernel — ctx.git (T-10-09)', () => {
  it('AC-10-16 (một phần: trailer): Aidev-Session, Aidev-Workflow id@hash8, AI-Agent mỗi agent đã ghi file kể từ commit trước; danh tính + baseSha + gitDir ghim', async () => {
    const { h: c, git, seen } = setup([
      agent('plan', 'reader'), agent('code', 'builder'), agent('fix', 'fixer'), { id: 'c1', uses: 'git.commit' },
      agent('code2', 'fixer'), { id: 'c2', uses: 'git.commit' }, { id: 'c3', uses: 'git.commit' },
    ]);
    const s = await create(c);
    await c.settle();
    expect(seen.errors).toEqual([]);
    expect(c.row(s.id).state).toBe('succeeded');
    const wf = { key: 'Aidev-Workflow', value: `build@${snapshotOf(c, s.id).slice(0, 8)}` };
    const head = [{ key: 'Aidev-Session', value: s.id }, wf];
    expect(trailersOf(git.calls)).toEqual([
      // `plan` (reader) không ghi file → không có dòng AI-Agent của nó.
      [...head, { key: 'AI-Agent', value: 'fake/fake-large' }, { key: 'AI-Agent', value: 'fake/fake-small' }],
      // Chỉ agent ghi file sau commit trước.
      [...head, { key: 'AI-Agent', value: 'fake/fake-small' }],
      // Không agent nào ghi file kể từ c2 → chỉ hai trailer.
      head,
    ]);
    expect(git.calls.find((x) => x.op === 'commit')?.req).toMatchObject({
      path: WT, gitDir: GIT_DIR, message: 'feat: x', identity: { name: 'Dev', email: 'd@x.invalid' }, baseSha: BASE,
    });
  });

  it('R4: thiếu danh tính → GitGatewayError config_error identity_missing, không gọi commit', async () => {
    const { h: c, git, seen } = setup([agent('code', 'builder'), { id: 'c1', uses: 'git.commit' }], { identity: null });
    await create(c);
    await c.settle();
    expect(seen.errors[0]).toBeInstanceOf(GitGatewayError);
    expect(seen.errors[0]).toMatchObject({ code: 'config_error', reason: 'identity_missing' });
    expect(git.calls.map((x) => x.op)).toEqual(['identity']);
  });

  it('R5b: baseStatus so base đã chốt với HEAD hiện tại (baseRef của workspace)', async () => {
    const base: BaseStatus = { aheadBy: 2, conflicts: [] };
    const { h: c, git, seen } = setup([{ id: 'check', uses: 'check' }], { base });
    await create(c);
    await c.settle();
    expect(seen.base).toEqual([base]);
    expect(git.calls).toEqual([{ op: 'baseStatus', req: { path: WT, gitDir: GIT_DIR, baseRef: 'origin/main', baseSha: BASE, sha: C1 } }]);
  });

  it('R5, R6: pushAndPr push đúng checkedSha lên branch của dev, PR có mục nguồn gốc + xung đột base; event base_conflict, pushed, pr_created', async () => {
    const base: BaseStatus = { aheadBy: 1, conflicts: ['a.ts'] };
    const { h: c, git, seen } = setup([agent('code', 'builder'), { id: 'check', uses: 'check' }, { id: 'pr', uses: 'git.pr' }], { base });
    const s = await create(c);
    await c.settle();
    expect(seen.errors).toEqual([]);
    expect(seen.pr).toEqual([{ kind: 'pr', url: 'https://example.invalid/pr/1', bodyBlockHash: expect.stringMatching(/^[0-9a-f]{64}$/), pushedSha: C1, baseStatus: base }]);
    const push = git.calls.find((x) => x.op === 'push')?.req;
    expect(push).toEqual({ path: WT, gitDir: GIT_DIR, sessionId: s.id, branch: `aidev/le-ba-mui/${s.seq}-them`, user: 'le-ba-mui', checkedSha: C1, lfs: true });
    const pr = git.calls.find((x) => x.op === 'createPr')?.req ?? {};
    expect(pr).toMatchObject({ branch: `aidev/le-ba-mui/${s.seq}-them`, user: 'le-ba-mui', baseBranch: 'main', title: 'Thêm validate' });
    const body = String(pr['body']);
    expect(body).toContain('## Xung đột với base');
    expect(body).toContain('- `a.ts`');
    expect(body).toContain('Phiên bản aidev: `2.0.0-test`');
    expect(body).toContain(`Workflow: \`build\` @ \`${snapshotOf(c, s.id)}\``);
    expect(body).toContain(`Commit đã kiểm (checkedSha): \`${C1}\``);
    expect(body).toContain('`builder`: `fake/fake-large`');
    expect(body).toContain('`check` tại `111111111111`: lint pass');
    const evs = c.committed.filter((e) => e.sessionId === s.id && ['base_conflict', 'pushed', 'pr_created'].includes(e.type));
    expect(evs.map((e) => [e.type, e.payload])).toEqual([
      ['base_conflict', { aheadBy: 1, files: ['a.ts'] }],
      ['pushed', { branch: `aidev/le-ba-mui/${s.seq}-them`, sha: C1, lfs: true }],
      ['pr_created', { kind: 'pr', url: 'https://example.invalid/pr/1', branch: `aidev/le-ba-mui/${s.seq}-them`, baseBranch: 'main' }],
    ]);
  });

  const PR_STEPS = [agent('code', 'builder'), { id: 'check', uses: 'check' }, { id: 'pr', uses: 'git.pr' }];
  const contentOf = (c: ChatHarness, sessionId: string) => c.call('session.prContent', { sessionId });

  it('AC-10-23, INV-04: khối `pr` của snapshot tới adapter; `compare` lưu nội dung trùng từng byte với bản đã đưa cho `gh`, event không mang nội dung', async () => {
    const pr = { host: 'other', new_url: '{web}/pulls/new?from={branch}&to={base}' };
    const made = { kind: 'compare', url: 'https://git.example.test/new', via: 'link', fallbackReason: 'gh_failed' } as const;
    const { h: c, git, seen } = setup(PR_STEPS, { pr, made });
    const s = await create(c);
    await c.settle();
    expect(seen.errors).toEqual([]);
    const sent = git.calls.find((x) => x.op === 'createPr')?.req ?? {};
    expect(sent['pr']).toEqual(pr);
    const content = { title: sent['title'], body: sent['body'] };
    expect(content.body).toContain('Nguồn gốc (aidev)');
    expect(seen.pr).toEqual([{ ...made, ...content, pushedSha: C1 }]);
    expect(await contentOf(c, s.id)).toEqual(content);
    expect(c.committed.find((e) => e.type === 'pr_created')?.payload).toEqual({ ...made, branch: sent['branch'], baseBranch: 'main' });
  });

  it('INV-12: tiêu đề và mục nguồn gốc đi qua cùng một bước che trước khi đưa lên PR và trước khi lưu', async () => {
    const secret = `gh${'p_'}${'a1B2'.repeat(9)}`;
    const { h: c, git } = setup(PR_STEPS, { made: { kind: 'compare', via: 'link' } });
    const s = (await c.call<{ session: SessionDetail }>('session.create', { workflowId: 'build', projectId: PROJECT_ID, request: 'x', title: `Đổi ${secret}` })).session;
    // Mục nguồn gốc liệt kê finding người dùng bỏ qua, chữ của nó do agent viết.
    c.db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state) VALUES ('R0', ?, 'xem', 1, 1, 'passed')").run(s.id);
    c.db.prepare(`INSERT INTO findings (id, session_id, source, severity, message, fingerprint, state, resolution_note, first_seen_run, last_seen_run, created_at, updated_at)
      VALUES ('F1', ?, 'review:x', 'minor', ?, 'fp', 'dismissed', ?, 'R0', 'R0', 1, 1)`).run(s.id, `thấy ${secret} trong log`, `bỏ qua ${secret}`);
    await c.settle();
    const sent = git.calls.find((x) => x.op === 'createPr')?.req ?? {};
    expect(sent['title']).toMatch(/^Đổi /);
    // Dòng đó có trong nội dung, chỉ phần khoá bị che.
    expect(sent['body']).toMatch(/thấy .+ trong log/);
    expect(JSON.stringify(sent)).not.toContain(secret);
    expect(await contentOf(c, s.id)).toEqual({ title: sent['title'], body: sent['body'] });
  });

  const stderrShown = async (commandStderrTail: string) => {
    const { h: c, seen } = setup(PR_STEPS, { made: { kind: 'compare', via: 'link', fallbackReason: 'command_failed', commandStderrTail } });
    const s = await create(c);
    await c.settle();
    expect(seen.errors).toEqual([]);
    expect(JSON.stringify(c.committed.find((e) => e.type === 'pr_created')?.payload)).not.toContain('commandStderrTail');
    return (await contentOf(c, s.id) as { commandStderrTail?: string }).commandStderrTail;
  };

  it('F10 §5, INV-12: phần cuối stderr đi qua cùng bước che như nội dung PR rồi mới tới session.prContent', async () => {
    const secret = `gh${'p_'}${'a1B2'.repeat(9)}`;
    const shown = await stderrShown(`lỗi 401 với ${secret} khi gọi host`);
    expect(shown).toMatch(/^lỗi 401 với .+ khi gọi host$/);
    expect(shown).not.toContain(secret);
  });

  it('F10 §5, INV-12: bản đã lưu mà còn khoá (luật che cũ) → che lúc đọc ra, vẫn trong trần 2 KB', async () => {
    const secret = `gh${'p_'}${'a1B2'.repeat(9)}`;
    const stored = (tail: string) => prContent(JSON.stringify({ kind: 'compare', via: 'link', fallbackReason: 'command_failed', title: 'Sửa', body: 'x', pushedSha: C1, commandStderrTail: tail }))?.commandStderrTail ?? '';
    expect(stored(`lỗi với ${secret} hết`)).toMatch(/^lỗi với (?!ghp_).+ hết$/);
    // Che làm chữ dài ra: vẫn giữ phần cuối trong trần.
    const long = stored(`${'token=a '.repeat(250)}hết`);
    expect(Buffer.byteLength(long)).toBeLessThanOrEqual(2048);
    expect(long).toMatch(/hết$/);
  });

  it('F10 §6: stderr quá trần 2 KB → giữ phần cuối, không cắt giữa một chữ, bước vẫn đạt', async () => {
    const shown = await stderrShown(`${'ấ'.repeat(1_000)} hết`) ?? '';
    expect(Buffer.byteLength(shown)).toBeLessThanOrEqual(2048);
    expect(Buffer.byteLength(shown)).toBeGreaterThan(2040);
    expect(shown).toMatch(/^ấ+ hết$/);
  });

  it('AC-10-23: kết quả `pr` hoặc `local` → session.prContent trả null; tiêu đề quá trần → bỏ nội dung, bước vẫn đạt', async () => {
    for (const o of [{}, { remote: false }]) {
      const { h: c } = setup(PR_STEPS, o);
      const s = await create(c);
      expect(await contentOf(c, s.id)).toBeNull();
      await c.settle();
      expect(await contentOf(c, s.id)).toBeNull();
      c.dispose();
    }
    const { h: c, seen } = setup(PR_STEPS, { made: { kind: 'compare', via: 'link' } });
    const s = await create(c);
    c.db.prepare('UPDATE sessions SET title = ? WHERE id = ?').run('ấ'.repeat(2_000), s.id);
    await c.settle();
    expect(seen.errors).toEqual([]);
    expect(seen.pr).toEqual([{ kind: 'compare', via: 'link', pushedSha: C1 }]);
    expect(await contentOf(c, s.id)).toBeNull();
  });

  it('F13 R2, R5b: rất nhiều file xung đột → PR và output của bước vẫn đủ, event chỉ giữ phần đầu danh sách; phiên không hỏng', async () => {
    const files = Array.from({ length: 500 }, (_, i) => `src/thư mục dài/module-${i}/index.ts`);
    const base: BaseStatus = { aheadBy: 3, conflicts: files, omitted: 120 };
    const { h: c, git, seen } = setup([agent('code', 'builder'), { id: 'check', uses: 'check' }, { id: 'pr', uses: 'git.pr' }], { base });
    const s = await create(c);
    await c.settle();
    expect(seen.errors).toEqual([]);
    expect(c.row(s.id).state).toBe('succeeded');
    expect(seen.pr).toEqual([{ kind: 'pr', url: 'https://example.invalid/pr/1', bodyBlockHash: expect.stringMatching(/^[0-9a-f]{64}$/), pushedSha: C1, baseStatus: base }]);
    const evs = c.committed.filter((e) => e.sessionId === s.id && ['base_conflict', 'pushed', 'pr_created'].includes(e.type));
    expect(evs.map((e) => e.type)).toEqual(['base_conflict', 'pushed', 'pr_created']);
    const { files: logged, omitted } = evs[0]?.payload as { files: string[]; omitted?: number };
    // Tính cả 120 file adapter đã bỏ ngoài 500 file đầu (T-12-77).
    expect(logged.length + (omitted ?? 0)).toBe(620);
    // Mô tả PR ghi 50 file đầu rồi nói còn bao nhiêu.
    expect(String(git.calls.find((x) => x.op === 'createPr')?.req['body'])).toContain('… và 570 mục khác');
    expect(logged.length).toBeGreaterThan(50);
    expect(logged.length).toBeLessThan(500);
    expect(logged).toEqual(files.slice(0, logged.length));
  });

  it('INV-06 (một phần): HEAD đổi sau bước policy → không push', async () => {
    // Bước check đọc HEAD hai lần (baseStatus, checkedSha), policy một lần; lần đọc trong pushAndPr HEAD đã sang commit khác.
    let calls = 0;
    const b = setup([{ id: 'check', uses: 'check' }, { id: 'pr', uses: 'git.pr' }], { head: () => (++calls > 3 ? '9'.repeat(40) : C1) });
    await create(b.h);
    await b.h.settle();
    expect(b.seen.errors[0]).toMatchObject({ code: 'workspace_error', reason: 'head_mismatch' });
    expect(b.git.calls.some((x) => x.op === 'push' || x.op === 'createPr')).toBe(false);
  });

  it('T-10-10 (02 §10.1): bước có defaults.recordHead ghi head_before / head_after của step run; bước khác để null; đọc HEAD lỗi → null, bước vẫn chạy', async () => {
    const C2 = '2'.repeat(40);
    let reads = 0;
    const heads = (c: ChatHarness, id: string) =>
      c.db.prepare('SELECT step_id AS stepId, head_before AS b, head_after AS a FROM step_runs WHERE session_id = ? ORDER BY id').all<{ stepId: string; b: string | null; a: string | null }>(id);
    const ok = setup([agent('code', 'builder'), { id: 'c1', uses: 'git.commit' }], { head: () => (++reads > 1 ? C2 : BASE) });
    const s = await create(ok.h);
    await ok.h.settle();
    expect(heads(ok.h, s.id)).toEqual([{ stepId: 'code', b: null, a: null }, { stepId: 'c1', b: BASE, a: C2 }]);
    ok.h.dispose();
    const bad = setup([{ id: 'c1', uses: 'git.commit' }], { head: () => { throw new Error('git hỏng'); } });
    const s2 = await create(bad.h);
    await bad.h.settle();
    expect(heads(bad.h, s2.id)).toEqual([{ stepId: 'c1', b: null, a: null }]);
    expect(bad.git.calls.map((x) => x.op)).toEqual(['identity', 'commit']);
  });

  it('R6: không có remote → kind local, không tạo PR, không event pushed', async () => {
    const { h: c, git, seen } = setup([{ id: 'check', uses: 'check' }, { id: 'pr', uses: 'git.pr' }], { remote: false });
    const s = await create(c);
    await c.settle();
    expect(seen.pr).toEqual([{ kind: 'local', pushedSha: C1 }]);
    expect(git.calls.some((x) => x.op === 'createPr')).toBe(false);
    const types = c.committed.filter((e) => e.sessionId === s.id).map((e) => e.type);
    expect(types).not.toContain('pushed');
    expect(c.committed.find((e) => e.type === 'pr_created')?.payload).toMatchObject({ kind: 'local' });
  });

  const PR = { prUrl: 'https://github.com/team/app/pull/7', branch: 'aidev/le-ba-mui/1-x', sha: BASE };
  const TO_PR = [{ id: 'c1', uses: 'git.commit' }, { id: 'check', uses: 'check' }, { id: 'pr', uses: 'git.pr' }];

  it('AC-10-29: session sửa tiếp một PR → đẩy vào branch của PR đó, output continued, event pushed + pr_updated, không tạo PR', async () => {
    const { h: c, git, seen } = setup(TO_PR, { pin: { ...PIN, continues: PR } });
    const s = await create(c);
    await c.settle();
    expect(seen.pr).toEqual([{ kind: 'pr', url: PR.prUrl, continued: true, bodyUpdated: false, pushedSha: C1 }]);
    expect(git.calls.filter((x) => !['identity', 'commit', 'baseStatus'].includes(x.op))).toEqual([{ op: 'pushContinued', req: { path: WT, gitDir: GIT_DIR, sessionId: expect.any(String) as string, continues: PR, user: 'le-ba-mui', checkedSha: C1, lfs: true } }]);
    const evs = c.committed.filter((e) => e.sessionId === s.id && ['pushed', 'pr_created', 'pr_updated'].includes(e.type));
    expect(evs.map((e) => [e.type, e.payload])).toEqual([
      ['pushed', { branch: PR.branch, sha: C1, lfs: true }], ['pr_updated', { url: PR.prUrl, branch: PR.branch, sha: C1, bodyUpdated: false }],
    ]);
  });

  it('AC-10-32: đẩy tiếp nhiều lần → chữ người dùng giữ nguyên, chỉ khối app viết lần trước được thay; `gh` lỗi → bước vẫn passed', async () => {
    const prText = { body: 'Tôi viết trước\r\n\r\n## Nguồn gốc (aidev)\r\nbản cũ' };
    const script: GitScript & { pin: WorkspacePin } = { pin: { ...PIN, continues: PR }, prText };
    const { h: c, seen } = setup(TO_PR, script);
    const next = async () => {
      const s = await create(c);
      await c.settle();
      expect(c.row(s.id).state).toBe('succeeded');
      return snapshotOf(c, s.id);
    };
    const before = prText.body;
    await next();
    // PR cũ chưa có khối: chữ cũ còn nguyên, khối mới ở cuối.
    expect(prText.body.startsWith(`${before}\n\n<!-- aidev:begin -->\n`)).toBe(true);
    expect(prText.body).toContain(`checkedSha): \`${'1'.repeat(40)}\``);
    prText.body += '\n\nTôi viết sau  \n';
    await next();
    expect(prText.body.match(/aidev:begin/g)).toHaveLength(1);
    expect([prText.body.startsWith(before), prText.body.endsWith('<!-- aidev:end -->\n\nTôi viết sau  \n')]).toEqual([true, true]);
    expect(seen.pr).toMatchObject([{ bodyUpdated: true }, { bodyUpdated: true }]);
    // Người dùng sửa chữ trong khối: khối đó để nguyên, thêm khối mới; lần sau chỉ thay khối mới.
    prText.body = prText.body.replace('Phiên bản aidev', 'Bản aidev');
    const edited = prText.body;
    await next();
    await next();
    expect(prText.body.startsWith(`${edited}\n\n`)).toBe(true);
    expect(prText.body.match(/aidev:begin/g)).toHaveLength(2);
    delete script.prText;
    await next();
    expect(seen.pr.at(-1)).toEqual({ kind: 'pr', url: PR.prUrl, continued: true, bodyUpdated: false, pushedSha: expect.any(String) });
  });

  it('F10 R20: session bắt đầu từ một PR tới bước git.pr → failed, không đẩy, không tạo PR', async () => {
    const fromPr = { prUrl: PR.prUrl, number: 7, headSha: BASE, targetBranch: 'main', fork: false, configSha: BASE };
    const { h: c, git } = setup(TO_PR, { pin: { ...PIN, fromPr } });
    const s = await create(c);
    await c.settle();
    expect(c.row(s.id)).toMatchObject({ state: 'failed', stateReason: 'workspace_error' });
    expect(git.calls.map((x) => x.op).filter((op) => ['push', 'pushContinued', 'createPr'].includes(op))).toEqual([]);
  });

  it('AC-10-30: PR đã đổi → bước failed, chạy tiếp vẫn chặn; "Mở PR mới" → đẩy lên branch riêng, tạo PR mới', async () => {
    const { h: c, git, seen } = setup(TO_PR, { pin: { ...PIN, continues: PR }, refuse: () => 'pr_head_moved' });
    const s = await create(c);
    await c.settle();
    expect(c.row(s.id)).toMatchObject({ state: 'failed', stateReason: 'workspace_error', resumable: 1 });
    await c.call('session.resume', { sessionId: s.id });
    await c.settle();
    expect(seen.errors).toMatchObject([{ reason: 'pr_head_moved' }, { reason: 'pr_head_moved' }]);
    expect(git.calls.some((x) => x.op === 'push' || x.op === 'createPr')).toBe(false);
    await c.call('session.resume', { sessionId: s.id, newPr: true });
    await c.settle();
    expect(git.calls.find((x) => x.op === 'push')?.req).toMatchObject({ branch: `aidev/le-ba-mui/${s.seq}-them`, checkedSha: C1 });
    expect(seen.pr).toMatchObject([{ kind: 'pr', url: 'https://example.invalid/pr/1' }]);
    expect(seen.pr[0]).not.toHaveProperty('continued');
    expect(c.row(s.id).state).toBe('succeeded');
  });
});
