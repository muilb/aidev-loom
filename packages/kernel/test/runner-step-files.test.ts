// T-06-59 (F06 R7, AC-06-38): việc dở của một bước ghi chỉ gồm file do chính các lần chạy trước của bước đó đổi. Hai bước ghi
// liền nhau mà chưa commit ở giữa: chạy tiếp bước sau không tính file của bước trước.
import { WorkflowSchema, type SessionDetail, type StepResult, type Workflow } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { StepContext, StepType } from '../src/runner/index.ts';
import type { ProjectGate, SessionWorktreePort } from '../src/session/index.ts';
import { type ChatHarness, chatHarness } from './helpers/chat-harness.ts';
import { TEST_AGENT_STEP } from './helpers/fake-agent.ts';
import { PROJECT_ID } from './helpers/runtime-stub.ts';

const BASE = 'b'.repeat(40);
type Files = Record<string, string | null>;

/** Một lần chạy của bước: sửa cây rồi trả kết quả (vắng = `passed`). */
interface Run {
  edit?: Files;
  fail?: 'interrupted' | 'step_failed' | 'no_changes';
}

const write = (id: string, extra: object = {}) => ({ id, uses: 'agent', with: { role: 'builder', profile: 'workspace-write', prompt: id }, ...extra });
const FLOW = (steps: object[]): Workflow =>
  WorkflowSchema.parse({ schema: 'aidev/workflow@1', id: 'flow', title: 'F', workspace: 'worktree', input: { request: 'required' }, steps });

let h: ChatHarness | undefined;
afterEach(() => {
  h?.dispose();
  h = undefined;
});

async function start(steps: object[], script: Record<string, Run[]>, o: { hash?: boolean } = {}) {
  /** Cây làm việc giả: file đổi so với commit cuối → nội dung (`null` = đã xoá). */
  const tree: Files = {};
  let readError: Error | null = null;
  let head = BASE;
  /** Commit mà mỗi lần đọc cây được so với. */
  const against: string[] = [];
  const states = (r: { baseSha: string }): Promise<Files> => {
    against.push(r.baseSha);
    return readError ? Promise.reject(readError) : Promise.resolve({ ...tree });
  };
  const port: SessionWorktreePort = {
    create: (req) => Promise.resolve({ path: 'D:/wt/x', branch: `aidev/u/${req.seq}-x`, headSha: req.pin.baseSha, gitDir: 'C:/repo/.git/worktrees/x', durationMs: 1 }),
    readHead: () => Promise.resolve(head),
    changedFiles: async (r) => Object.keys(await states(r)),
    ...(o.hash === false ? {} : { fileStates: states }),
    captureConfig: () => Promise.resolve({ worktree: 'D:/wt/x', salt: '0'.repeat(32), files: [], modulesDirs: [] }),
    enforceConfig: () => Promise.resolve({ changes: [] }),
  };
  /** `bước:cause` → việc dở lõi báo ngay trước lượt. */
  const seen: [string, readonly string[]][] = [];
  const agent: StepType = {
    ...TEST_AGENT_STEP,
    async run(ctx: StepContext): Promise<StepResult> {
      seen.push([`${ctx.step.id}:${ctx.cause}`, (await ctx.workspace?.pendingFiles?.()) ?? []]);
      const run = script[ctx.step.id]?.shift() ?? {};
      await TEST_AGENT_STEP.run(ctx);
      Object.assign(tree, run.edit);
      return run.fail ? { status: 'failed', reason: run.fail, findings: [] } : { status: 'passed', output: {} };
    },
  };
  const pin = { user: 'u', baseSha: BASE, baseBranch: 'main', baseRef: 'main', lfs: false, submodules: false, projectBase: false };
  const projectGate: ProjectGate = { check: () => Promise.resolve(null), pin: () => Promise.resolve({ blocked: null, pin }) };
  const c = (h = chatHarness({ workflows: [FLOW(steps)], projectGate, worktrees: port, agentStep: agent }));
  const { session } = await c.call<{ session: SessionDetail }>('session.create', { workflowId: 'flow', projectId: PROJECT_ID, request: 'r' });
  await c.settle();
  const resume = async (extra: object = {}) => {
    await c.call('session.resume', { sessionId: session.id, ...extra });
    await c.settle();
  };
  return { c, id: session.id, tree, against, seen, resume, setHead: (sha: string) => void (head = sha), setReadError: (e: Error | null) => void (readError = e) };
}

describe('kernel — việc dở của bước ghi chỉ gồm file của chính bước (T-06-59, F06 R7)', () => {
  const TWO = [write('mot'), write('hai')];

  it('AC-06-38: bước sau bị ngắt khi chưa ghi gì → chạy tiếp: không có việc dở, dù file của bước trước chưa commit', async () => {
    const t = await start(TWO, { mot: [{ edit: { 'mot.ts': 'a' } }], hai: [{ fail: 'interrupted' }] });
    await t.resume();
    expect(t.seen).toEqual([['mot:start', []], ['hai:start', []], ['hai:resume', []]]);
  });

  it('AC-06-38: bước sau bị ngắt khi đã ghi dở → chỉ file bước đó tạo, sửa tiếp hoặc xoá; file bước trước không đổi thì không tính', async () => {
    const t = await start(TWO, {
      mot: [{ edit: { 'mot.ts': 'a', 'chung.ts': 'a', 'bo.ts': 'a' } }],
      hai: [{ edit: { 'hai.ts': 'b', 'chung.ts': 'b', 'bo.ts': null }, fail: 'interrupted' }],
    });
    await t.resume();
    expect([...(t.seen.at(-1)?.[1] ?? [])].sort()).toEqual(['bo.ts', 'chung.ts', 'hai.ts']);
  });

  it('AC-06-38: ngắt nhiều lần → cộng dồn mọi lần chạy dở của bước', async () => {
    const t = await start(TWO, {
      mot: [{ edit: { 'mot.ts': 'a' } }],
      hai: [{ edit: { 'x.ts': '1' }, fail: 'interrupted' }, { edit: { 'y.ts': '1' }, fail: 'interrupted' }, { fail: 'interrupted' }],
    });
    await t.resume();
    await t.resume();
    await t.resume();
    expect(t.seen.slice(1)).toEqual([['hai:start', []], ['hai:resume', ['x.ts']], ['hai:resume', ['x.ts', 'y.ts']], ['hai:resume', ['x.ts', 'y.ts']]]);
  });

  it('AC-06-38: vòng sửa (goto) bị ngắt → chạy tiếp không tính thay đổi chưa commit của vòng trước, kể cả của bước gây ra goto', async () => {
    const t = await start([write('mot'), write('hai', { on_fail: { goto: 'mot', max_attempts: 2, feedback: 'none' } })], {
      mot: [{ edit: { 'vong1.ts': 'a' } }, { edit: { 'vong2.ts': 'a' }, fail: 'interrupted' }],
      hai: [{ edit: { 'hai.ts': 'a' }, fail: 'step_failed' }],
    });
    await t.resume();
    expect(t.seen.map(([s]) => s).slice(0, 4)).toEqual(['mot:start', 'hai:start', 'mot:goto', 'mot:resume']);
    expect(t.seen[3]?.[1]).toEqual(['vong2.ts']);
  });

  it('T-06-59: lùi về bước trước rồi chạy lại bước sau → file bước trước vừa đổi không thành việc dở của bước sau', async () => {
    const t = await start(TWO, {
      mot: [{ edit: { 'mot.ts': 'a' } }, { edit: { 'mot.ts': 'a2', 'them.ts': 'a2' } }],
      hai: [{ edit: { 'hai.ts': 'b' }, fail: 'interrupted' }],
    });
    await t.resume({ fromStepId: 'mot' });
    expect(t.seen.at(-1)).toEqual(['hai:resume', ['hai.ts']]);
  });

  it('T-06-56 (02 §2.5): file chưa commit = đổi so với commit cuối engine đã ghi nhận; chưa ghi commit nào → so với baseSha', async () => {
    const head = 'c'.repeat(40);
    const t = await start([write('mot')], { mot: [{ edit: { 'x.ts': '1' }, fail: 'interrupted' }] });
    expect(t.against).toEqual([BASE]);
    t.c.db.prepare('UPDATE step_runs SET head_after = ?').run(head);
    t.setHead(head);
    await t.resume();
    // Mốc của lần chạy lại, rồi việc dở của nó.
    expect(t.against.slice(1)).toEqual([head, head]);
    expect(t.seen.at(-1)).toEqual(['mot:resume', ['x.ts']]);
  });

  it('T-06-59: file dở đã commit hay đã trả về như cũ → không còn là việc dở', async () => {
    const dirty: Run = { edit: { 'x.ts': '1', 'y.ts': '1' }, fail: 'interrupted' };
    const t = await start(TWO, { mot: [{ edit: { 'mot.ts': 'a' } }], hai: [dirty, { fail: 'interrupted' }] });
    await t.resume();
    delete t.tree['x.ts'];
    await t.resume();
    expect(t.seen.slice(-2)).toEqual([['hai:resume', ['x.ts', 'y.ts']], ['hai:resume', ['y.ts']]]);
  });

  it('T-06-59: lần chạy lỗi trước khi mở lượt agent không làm mất mốc của lần trước', async () => {
    const t = await start(TWO, {
      mot: [{ edit: { 'mot.ts': 'a' } }],
      hai: [{ edit: { 'x.ts': '1' }, fail: 'interrupted' }],
    });
    t.setReadError(new Error('index.lock'));
    await t.resume();
    t.setReadError(null);
    await t.resume();
    expect(t.seen.at(-1)).toEqual(['hai:resume', ['x.ts']]);
  });

  it('T-06-59: lần chạy dở không có mốc (session tạo ở bản cũ) → tính mọi file chưa commit, như trước', async () => {
    const t = await start(TWO, { mot: [{ edit: { 'mot.ts': 'a' } }], hai: [{ edit: { 'x.ts': '1' }, fail: 'interrupted' }] });
    t.c.db.prepare('UPDATE step_runs SET files_before = NULL').run();
    await t.resume();
    expect(t.seen.at(-1)).toEqual(['hai:resume', ['mot.ts', 'x.ts']]);
  });

  it('T-06-59: port không có băm nội dung → so theo đường dẫn', async () => {
    const t = await start(TWO, { mot: [{ edit: { 'mot.ts': 'a' } }], hai: [{ edit: { 'x.ts': '1' }, fail: 'interrupted' }] }, { hash: false });
    await t.resume();
    expect(t.seen.at(-1)).toEqual(['hai:resume', ['x.ts']]);
  });

  it('T-06-59: bước agent chỉ đọc không ghi mốc', async () => {
    const t = await start([{ id: 'plan', uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt: 'x' } }, write('mot')], { mot: [{}] });
    expect(t.c.db.prepare('SELECT step_id AS s, files_before AS f FROM step_runs ORDER BY id').all()).toEqual([{ s: 'plan', f: null }, { s: 'mot', f: '{}' }]);
  });
});
