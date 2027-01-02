// T-03-08: khối `git` của `session.get` (F03 R1c, AC-03-14 engine) và `branch` / `prUrl` trên topic `sessions` (T-01-09,
// F01 Q2 phương án (a)): cùng một cách đọc `workspace_json` + output `git.pr` mới nhất (`session/git-view.ts`).
import { SessionDetailSchema, SessionNodeSchema, WorkflowSchema, type SessionDetail, type SessionNode, type StepResult, type WorkspacePin } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { StepType } from '../src/runner/index.ts';
import { newId, nodeLinks, type SessionWorktreePort } from '../src/session/index.ts';
import { type ChatHarness, chatHarness } from './helpers/chat-harness.ts';
import { CHAT_WORKFLOW, PROJECT_ID } from './helpers/runtime-stub.ts';

const BASE = 'b'.repeat(40);
const SHA = 'a'.repeat(40);
const PR = 'https://github.example/o/r/pull/7';
const PIN: WorkspacePin = {
  user: 'dev-a', baseSha: BASE, baseBranch: 'main', baseRef: 'origin/main', fetchedAt: 5_000, fetchStale: true, lfs: false, submodules: false, projectBase: true,
};
const FLOW = WorkflowSchema.parse({
  schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', workspace: 'worktree', input: { request: 'optional' },
  steps: [{ id: 'test', uses: 'check' }, { id: 'pr', uses: 'git.pr' }, { id: 'sau', uses: 'test.gate' }],
});

let h: ChatHarness | undefined;
afterEach(() => {
  h?.dispose();
  h = undefined;
});

const step = (id: string, run: StepType['run']): StepType => ({
  id, parseConfig: (raw) => raw ?? {}, defaults: { timeoutMin: 1, resumable: false, writes: false }, run,
});

/** Session `flow` có worktree; bước `pr` (git.pr giả) và `sau` chờ test gọi `release`. */
async function start(pin: WorkspacePin | null = PIN) {
  const waiting = new Map<string, (r: StepResult) => void>();
  const wait: StepType['run'] = (ctx) => new Promise((resolve) => waiting.set(ctx.step.id, resolve));
  const worktrees: SessionWorktreePort = {
    create: (r) => Promise.resolve({
      path: 'D:/wt/1', branch: `aidev/${r.pin.user}/${r.seq}-viec`, headSha: r.pin.baseSha, gitDir: 'C:/repo/web-shop/.git/worktrees/1', durationMs: 1,
    }),
    readHead: () => Promise.resolve(SHA),
    changedFiles: () => Promise.resolve([]),
    captureConfig: () => Promise.reject(new Error('không dùng')),
    enforceConfig: () => Promise.resolve({ changes: [] }),
  };
  h = chatHarness({
    workflows: [FLOW, CHAT_WORKFLOW], worktrees,
    projectGate: { check: () => Promise.resolve(null), pin: () => Promise.resolve({ blocked: null, pin }) },
    extraSteps: [step('git.pr', wait), ...['check', 'policy'].map((x) => step(x, () => Promise.resolve({ status: 'passed', output: {} }))), step('test.gate', wait)],
  });
  const ch = h;
  const { session } = await ch.call<{ session: SessionDetail }>('session.create', { workflowId: 'flow', request: 'việc', projectId: PROJECT_ID });
  const id = session.id;
  const until = async (stepId: string) => {
    for (let i = 0; i < 500 && !waiting.has(stepId); i++) await new Promise((r) => setTimeout(r, 2));
    const release = waiting.get(stepId);
    if (!release) throw new Error(`bước ${stepId} chưa chạy`);
    return release;
  };
  /** `git` của `session.get`, kiểm đủ schema contract (router thật cũng kiểm output). */
  const git = async () => SessionDetailSchema.parse(await ch.call('session.get', { sessionId: id })).git;
  /** Node / detail mới nhất đã đẩy lên topic. */
  const lastNode = () => {
    const ev = ch.published.filter((p) => p.topic === 'sessions').flatMap((p) => p.events as { node?: SessionNode }[]).filter((e) => e.node?.id === id).at(-1);
    const n = SessionNodeSchema.parse(ev?.node);
    return { branch: n.branch, prUrl: n.prUrl };
  };
  const lastDetail = () => (ch.published.filter((p) => p.topic === `session:${id}`).flatMap((p) => p.events as { type: string; session?: SessionDetail }[]).filter((e) => e.type === 'session').at(-1)?.session);
  const setWs = (ws: unknown) => ch.db.prepare('UPDATE sessions SET workspace_json = ? WHERE id = ?').run(typeof ws === 'string' ? ws : JSON.stringify(ws), id);
  const ws = () => JSON.parse(ch.db.prepare('SELECT workspace_json AS w FROM sessions WHERE id = ?').get<{ w: string }>(id)?.w ?? '{}') as Record<string, unknown>;
  let n = 0;
  const run = (stepId: string, out: unknown) =>
    ch.db.prepare(`INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state, output_json) VALUES (?, ?, ?, 9, 1, 'passed', ?)`)
      .run(newId(1_800_000_000_000 + n++), id, stepId, out === null ? null : JSON.stringify(out));
  return { ch, id, session, until, git, lastNode, lastDetail, setWs, ws, run };
}

describe('kernel/session — git của session.get và topic sessions (T-03-08)', () => {
  it('AC-03-14 (engine), AC-01-13: có worktree → branch, base, "base có thể cũ"; xong git.pr → PR, pushedSha, base đã tiến; đẩy ngay lên topic dù bước sau còn chạy', async () => {
    const t = await start();
    expect(t.session.git).toBeNull(); // chưa tạo worktree
    const releasePr = await t.until('pr');
    const branch = `aidev/dev-a/${t.session.seq}-viec`;
    const git = { branch, baseBranch: 'main', baseRef: 'origin/main', baseSha: BASE, fetchedAt: 5_000, stale: true, baseStatus: null, prUrl: null, pushedSha: null };
    expect(await t.git()).toEqual(git);
    // `workspace_created` → đẩy lại ngay, không chờ đổi trạng thái session.
    expect(t.lastNode()).toEqual({ branch, prUrl: null });
    expect(t.lastDetail()?.git).toEqual(git);
    const conflicts = ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts', 'f.ts', 'g.ts'];
    releasePr({ status: 'passed', output: { kind: 'pr', url: PR, pushedSha: SHA, baseStatus: { aheadBy: 3, conflicts, omitted: 10 } } });
    const releaseNext = await t.until('sau');
    const done = { ...git, prUrl: PR, pushedSha: SHA, baseStatus: { aheadBy: 3, conflicts: conflicts.slice(0, 5), moreConflicts: 12 } };
    expect(await t.git()).toEqual(done);
    expect(t.ch.row(t.id).state).toBe('running');
    expect(t.lastNode()).toEqual({ branch, prUrl: PR });
    expect(t.lastDetail()?.git).toEqual(done);
    releaseNext({ status: 'passed', output: {} });
    await t.ch.settle();
    expect(t.lastNode()).toEqual({ branch, prUrl: PR });
  });

  it('AC-03-14 (engine): PR chỉ nhận https:// của kind pr; compare / http → prUrl null vẫn có pushedSha; local → chưa đẩy; lấy output git.pr mới nhất', async () => {
    const t = await start();
    await t.until('pr');
    t.run('pr', { kind: 'pr', url: 'http://git.local/o/r/pull/1', pushedSha: SHA });
    expect(await t.git()).toMatchObject({ prUrl: null, pushedSha: SHA, baseStatus: null });
    t.run('pr', { kind: 'compare', url: 'https://github.example/o/r/compare/main...x', pushedSha: SHA });
    expect(await t.git()).toMatchObject({ prUrl: null, pushedSha: SHA });
    t.run('pr', { kind: 'local', pushedSha: SHA });
    expect(await t.git()).toMatchObject({ prUrl: null, pushedSha: null });
    t.run('pr', { kind: 'pr', url: PR, pushedSha: SHA });
    // Lần chạy sau không có output, hoặc output giống PR nhưng của bước khác → không tính.
    t.run('pr', null);
    t.run('sau', { kind: 'pr', url: `${PR}9`, pushedSha: SHA });
    expect(await t.git()).toMatchObject({ prUrl: PR, pushedSha: SHA });
    t.run('pr', { kind: 'pr', url: PR }); // thiếu pushedSha: sai schema
    expect(await t.git()).toMatchObject({ prUrl: null, pushedSha: null });
  });

  it('AC-03-14 (engine): base local → fetchedAt null, stale false; workspace_json hỏng / thiếu trường → git null, session.get không lỗi', async () => {
    const t = await start();
    await t.until('pr');
    const { fetchedAt: _f, fetchStale: _s, ...local } = t.ws();
    t.setWs({ ...local, baseRef: 'main' });
    expect(await t.git()).toMatchObject({ baseRef: 'main', fetchedAt: null, stale: false });
    t.setWs({ ...local, branch: 'main' });
    expect(await t.git()).toBeNull();
    t.setWs('{hỏng');
    expect(await t.git()).toBeNull();
  });

  it('đường dẫn xung đột dài quá trần của contract → cắt, không làm hỏng session.get', async () => {
    const t = await start();
    await t.until('pr');
    t.run('pr', { kind: 'pr', url: PR, pushedSha: SHA, baseStatus: { aheadBy: 1, conflicts: ['x'.repeat(1_200)] } });
    expect((await t.git())?.baseStatus).toEqual({ aheadBy: 1, conflicts: ['x'.repeat(1_000)], moreConflicts: 0 });
  });

  it('session không có worktree → git null, node branch / prUrl null', async () => {
    const t = await start(null);
    await t.until('pr');
    expect(await t.git()).toBeNull();
    expect(t.lastNode()).toEqual({ branch: null, prUrl: null });
    expect(nodeLinks({ workspaceJson: '{"branch":"main"}', prOutputJson: null })).toEqual({ branch: null, prUrl: null });
    expect(nodeLinks({ workspaceJson: '{hỏng', prOutputJson: '{hỏng' })).toEqual({ branch: null, prUrl: null });
  });
});
