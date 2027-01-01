// T-10-12 (F10 R8, AC-10-08; 02 §2.4): `session.fork` — nguồn phải ở trạng thái cuối, session mới cùng / khác workflow,
// `parent_id` = nguồn, base = `pushedSha` (đã PR) hoặc commit cuối engine ghi nhận, chưa commit → base của nguồn. Cổng
// project giả ghi lại yêu cầu (`forkSha`, `base`); tiền kiểm git thật với `{forkSha}` ở `services/project` + `adapters/git`.
import { ApiFailure, WorkflowSchema, type SessionDetail, type Workflow, type WorkspacePin } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { recordedHead } from '../src/session/resume.ts';
import { decisionLedger } from '../src/decider/index.ts';
import type { StepType } from '../src/runner/index.ts';
import { type ForkTarget, forkSession, type ProjectGatePinRequest, runtimeOf, type SessionWorktreePort } from '../src/session/index.ts';
import { type ChatHarness, chatHarness } from './helpers/chat-harness.ts';
import { CHAT_WORKFLOW, PROJECT_ID, testHash } from './helpers/runtime-stub.ts';

const BASE = 'b'.repeat(40);
const C1 = '1'.repeat(40);
const PUSHED = 'f'.repeat(40);
const PIN: WorkspacePin = { user: 'le-ba-mui', baseSha: BASE, baseBranch: 'develop', baseRef: 'origin/develop', lfs: false, submodules: false, projectBase: true };

const flow = (id: string, steps: unknown[], extra: Record<string, unknown> = {}): Workflow =>
  WorkflowSchema.parse({ schema: 'aidev/workflow@1', id, title: id, workspace: 'worktree', input: { request: 'required' }, steps, ...extra });

/** `git.commit` lần lượt trả các sha trong `commits` (null = không thay đổi); `git.pr` trả `pushedSha`; `fail` trượt. */
function steps(commits: (string | null)[]): StepType[] {
  let n = 0;
  const step = (id: string, run: () => unknown): StepType => ({
    id, parseConfig: (raw) => raw ?? {}, defaults: { timeoutMin: 5, resumable: true, writes: false },
    run: () => Promise.resolve({ status: 'passed', output: run(), findings: [] }),
  });
  return [
    step('git.commit', () => {
      const sha = commits[n++] ?? null;
      return { sha, empty: sha === null };
    }),
    // `check` / `policy` giả: quy tắc 6 (02 §3.8) cần bước kiểm trước `git.pr`, lõi chèn `policy` (T-08-08).
    step('check', () => ({ checkedSha: C1, results: [] })),
    step('policy', () => ({ checkedSha: C1, violations: [], overridden: false })),
    step('git.pr', () => ({ kind: 'pr', url: 'https://example.invalid/pr/1', pushedSha: PUSHED })),
    { id: 'fail', parseConfig: () => ({}), defaults: { timeoutMin: 5, resumable: false, writes: false }, run: () => Promise.resolve({ status: 'failed', reason: 'step_failed', findings: [] }) },
  ];
}

const worktrees: SessionWorktreePort = {
  create: (req) => Promise.resolve({ path: `D:/wt/${req.sessionId}`, branch: `aidev/le-ba-mui/${req.seq}-x`, headSha: req.pin.baseSha, gitDir: 'C:/repo/.git/worktrees/x', durationMs: 1 }),
  readHead: () => Promise.resolve(C1),
  changedFiles: () => Promise.resolve([]),
  captureConfig: (r) => Promise.resolve({ worktree: r.path, salt: '0'.repeat(32), files: [], modulesDirs: [] }),
  enforceConfig: () => Promise.resolve({ changes: [] }),
};

let h: ChatHarness | undefined;
afterEach(() => {
  h?.dispose();
  h = undefined;
});

function setup(src: unknown[], commits: (string | null)[] = [], decisionCalls?: () => number, more: Workflow[] = []) {
  const gate: ProjectGatePinRequest[] = [];
  h = chatHarness({
    workflows: [flow('build', src), flow('review', [{ id: 'c', uses: 'git.commit' }], { title: 'Review' }), ...more, CHAT_WORKFLOW],
    projectGate: {
      check: () => Promise.resolve(null),
      pin: (req) => {
        gate.push(req);
        return Promise.resolve({ blocked: null, pin: { ...PIN, ...(req.forkSha ? { baseSha: req.forkSha, projectBase: false } : {}) } });
      },
    },
    worktrees,
    ...(decisionCalls ? { decisionCalls } : {}),
    extraSteps: steps(commits),
  });
  return { h, gate };
}

const create = async (c: ChatHarness, workflowId = 'build') =>
  (await c.call<{ session: SessionDetail }>('session.create', { workflowId, projectId: PROJECT_ID, request: 'Thêm validate', title: 'Validate email' })).session;
const forkWith = async (c: ChatHarness, sessionId: string, over: object) => (await c.call<{ session: SessionDetail }>('session.fork', { sessionId, ...over })).session;
const fork = (c: ChatHarness, sessionId: string, workflowId?: string) => forkWith(c, sessionId, workflowId ? { workflowId } : {});
const rowOf = (c: ChatHarness, id: string) =>
  c.db.prepare('SELECT parent_id AS parentId, workspace_pin_json AS pin, title, request, params_json AS params FROM sessions WHERE id = ?')
    .get<{ parentId: string | null; pin: string | null; title: string; request: string | null; params: string }>(id);
const pinOf = (c: ChatHarness, id: string) => JSON.parse(rowOf(c, id)?.pin ?? 'null') as WorkspacePin;

async function failure(p: Promise<unknown>): Promise<ApiFailure['error']> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiFailure) return e.error;
    throw e;
  }
  throw new Error('không ném lỗi');
}

describe('kernel — session.fork (T-10-12)', () => {
  it('AC-10-08: fork session đã PR → session mới có base = pushedSha của nguồn, parent_id = nguồn, cùng workflow giữ yêu cầu / tiêu đề', async () => {
    const { h: c, gate } = setup([{ id: 'c1', uses: 'git.commit' }, { id: 'ck', uses: 'check' }, { id: 'pr', uses: 'git.pr' }], [C1]);
    const src = await create(c);
    await c.settle();
    expect(c.row(src.id).state).toBe('succeeded');
    const s = await fork(c, src.id);
    expect(s).toMatchObject({ state: 'queued', title: 'Validate email', workflow: { id: 'build' } });
    expect(rowOf(c, s.id)).toMatchObject({ parentId: src.id, request: 'Thêm validate' });
    expect(pinOf(c, s.id).baseSha).toBe(PUSHED);
    // Tiền kiểm T-10-08 với base = commit nguồn, cùng branch base (và kiểu remote / local) của nguồn.
    expect(gate.at(-1)).toMatchObject({ projectId: PROJECT_ID, forkSha: PUSHED, base: { kind: 'remote', branch: 'develop' } });
    expect(c.committed.filter((e) => e.type === 'session_created').map((e) => e.sessionId)).toEqual([src.id, s.id]);
    // Session mới chạy như mọi session: worktree tạo từ đúng commit fork.
    await c.settle();
    const ws = c.db.prepare('SELECT workspace_json AS w FROM sessions WHERE id = ?').get<{ w: string }>(s.id)?.w ?? '{}';
    expect(JSON.parse(ws)).toMatchObject({ baseSha: PUSHED, baseBranch: 'develop' });
  });

  it('R8: chưa PR → commit cuối engine ghi nhận (bỏ commit rỗng); chưa commit gì → base đã chốt của nguồn', async () => {
    const a = setup([{ id: 'c1', uses: 'git.commit' }, { id: 'c2', uses: 'git.commit' }], [C1, null]);
    const src = await create(a.h);
    await a.h.settle();
    expect(pinOf(a.h, (await fork(a.h, src.id)).id).baseSha).toBe(C1);
    a.h.dispose();
    const b = setup([{ id: 'c1', uses: 'git.commit' }], [null]);
    const src2 = await create(b.h);
    await b.h.settle();
    expect(pinOf(b.h, (await fork(b.h, src2.id)).id).baseSha).toBe(BASE);
  });

  it('F10 R20: nguồn bắt đầu từ một PR → không fork được; chưa commit gì thì commit cuối là commit của PR, không phải điểm rẽ', async () => {
    const { h: c } = setup([{ id: 'c1', uses: 'git.commit' }], [null]);
    const src = await create(c);
    await c.settle();
    const fromPr = { prUrl: 'https://github.com/a/b/pull/7', number: 7, headSha: PUSHED, targetBranch: 'main', fork: false, configSha: C1 };
    c.db.prepare('UPDATE sessions SET workspace_pin_json = ? WHERE id = ?').run(JSON.stringify({ ...PIN, fromPr }), src.id);
    expect(await failure(fork(c, src.id))).toMatchObject({ code: 'validation_failed', reason: 'fork_from_pr' });
    c.db.prepare('UPDATE step_runs SET head_after = NULL').run();
    expect(recordedHead(c.db, src.id, PIN)).toBe(PUSHED);
  });

  it('R8: nguồn kết thúc failed vẫn fork được (commit trước bước trượt); khác workflow → tiêu đề / tham số theo workflow mới', async () => {
    const { h: c } = setup([{ id: 'c1', uses: 'git.commit' }, { id: 'boom', uses: 'fail' }], [C1]);
    const src = await create(c);
    await c.settle();
    expect(c.row(src.id).state).toBe('failed');
    const s = await fork(c, src.id, 'review');
    expect(s).toMatchObject({ workflow: { id: 'review' }, title: 'Thêm validate' });
    expect(rowOf(c, s.id)).toMatchObject({ parentId: src.id, request: 'Thêm validate', params: '{}' });
    expect(pinOf(c, s.id).baseSha).toBe(C1);
  });

  it('AC-14-16 (T-14-16): fork là session mới → trần quyết định theo Settings lúc fork, đếm riêng; nguồn giữ trần của nó', async () => {
    let calls = 1;
    const { h: c } = setup([{ id: 'c1', uses: 'git.commit' }], [C1], () => calls);
    const src = await create(c);
    await c.settle();
    calls = 2;
    const s = await fork(c, src.id);
    const { reserve } = decisionLedger(c.services);
    expect([1, 2].map(() => reserve(src.id))).toEqual(['ok', 'exhausted']);
    expect([1, 2, 3].map(() => reserve(s.id))).toEqual(['ok', 'ok', 'exhausted']);
  });

  it('R8: nguồn chưa ở trạng thái cuối → conflict; nguồn không có worktree → validation_failed; không có session → not_found; không tạo gì', async () => {
    const { h: c } = setup([{ id: 'c1', uses: 'git.commit' }], [C1]);
    const src = await create(c);
    expect(await failure(fork(c, src.id))).toMatchObject({ code: 'conflict', reason: 'state' });
    const chat = (await c.call<{ session: SessionDetail }>('session.create', { workflowId: 'chat', projectId: PROJECT_ID, request: 'hỏi' })).session;
    await c.call('session.cancel', { sessionId: chat.id });
    expect(await failure(fork(c, chat.id))).toMatchObject({ code: 'validation_failed', reason: 'fork_needs_worktree' });
    expect(await failure(fork(c, '01JF0000000000000000000X99'))).toMatchObject({ code: 'not_found' });
    const n = c.db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE parent_id IS NOT NULL').get<{ n: number }>()?.n;
    expect(n).toBe(0);
  });

  describe('F17 R23 (T-17-35): yêu cầu, tham số, tiêu đề, budget, bản workflow mới', () => {
    const PARAMS = { params: { approvePlan: { type: 'boolean', default: false }, area: { type: 'string', default: 'api' } } };
    const REWORK = flow('rework', [{ id: 'c', uses: 'git.commit' }], PARAMS);
    const seen = (hash: string) => ({ expectedWorkflow: { source: 'built-in', hash } });
    const budgetOf = (c: ChatHarness, id: string) => JSON.parse(c.db.prepare('SELECT budget_json AS b FROM sessions WHERE id = ?').get<{ b: string }>(id)?.b ?? '{}') as { tokens: number };

    /** Nguồn đã xong, có commit C1, tham số `area: 'web'` và budget riêng. */
    async function source() {
      const { h: c } = setup([{ id: 'c1', uses: 'git.commit' }], [C1], undefined, [REWORK]);
      const { session } = await c.call<{ session: SessionDetail }>('session.create', {
        workflowId: 'rework', projectId: PROJECT_ID, request: 'Thêm validate', title: 'Validate email', params: { area: 'web' }, budget: { tokens: 1_000 },
      });
      await c.settle();
      return { c, src: session.id };
    }

    it('đưa giá trị mới → session mới dùng đúng các giá trị đó, vẫn tách từ commit của nguồn; nguồn giữ nguyên', async () => {
      const { c, src } = await source();
      const before = rowOf(c, src);
      const s = await forkWith(c, src, { request: 'Sửa theo review', title: 'Lần sửa 1', params: { approvePlan: true }, budget: { tokens: 2_000 } });
      // `params` thay trọn bộ: `area` về mặc định của workflow, không giữ 'web' của nguồn.
      expect(rowOf(c, s.id)).toMatchObject({ parentId: src, request: 'Sửa theo review', title: 'Lần sửa 1' });
      expect(JSON.parse(rowOf(c, s.id)?.params ?? '')).toEqual({ approvePlan: true, area: 'api' });
      expect(budgetOf(c, s.id).tokens).toBe(2_000);
      expect(pinOf(c, s.id).baseSha).toBe(C1);
      expect(rowOf(c, src)).toEqual(before);
    });

    it('không đưa gì → như trước: giữ yêu cầu, tiêu đề, tham số của nguồn; budget mặc định, không theo nguồn', async () => {
      const { c, src } = await source();
      const s = await forkWith(c, src, {});
      expect(rowOf(c, s.id)).toMatchObject({ request: 'Thêm validate', title: 'Validate email' });
      expect(JSON.parse(rowOf(c, s.id)?.params ?? '')).toEqual({ approvePlan: false, area: 'web' });
      expect(budgetOf(c, s.id).tokens).toBeGreaterThan(1_000);
    });

    it('chỉ đưa yêu cầu → phần còn lại vẫn của nguồn; khác workflow → tham số, tiêu đề đưa vào được dùng', async () => {
      const { c, src } = await source();
      const same = await forkWith(c, src, { request: 'Sửa theo review' });
      expect(rowOf(c, same.id)).toMatchObject({ request: 'Sửa theo review', title: 'Validate email' });
      expect(JSON.parse(rowOf(c, same.id)?.params ?? '')).toMatchObject({ area: 'web' });
      const plain = (await c.call<{ session: SessionDetail }>('session.create', { workflowId: 'build', projectId: PROJECT_ID, request: 'x' })).session;
      await c.settle();
      const other = await forkWith(c, plain.id, { workflowId: 'rework', title: 'Khác', params: { area: 'cli' } });
      expect(rowOf(c, other.id)).toMatchObject({ request: 'x', title: 'Khác' });
      expect(JSON.parse(rowOf(c, other.id)?.params ?? '')).toMatchObject({ area: 'cli' });
    });

    it('INV-21: bản workflow khác bản đã xem → conflict; tham số lạ, yêu cầu rỗng, budget vượt trần → từ chối; không tạo session nào', async () => {
      const { c, src } = await source();
      expect(await failure(forkWith(c, src, seen('0'.repeat(64))))).toMatchObject({ code: 'conflict', reason: 'workflow_changed' });
      expect(await failure(forkWith(c, src, { params: { la: 1 } }))).toMatchObject({ code: 'invalid_input' });
      expect(await failure(forkWith(c, src, { request: '' }))).toMatchObject({ code: 'validation_failed' });
      expect(await failure(forkWith(c, src, { budget: { tokens: 1_000_000_000 } }))).toMatchObject({ fieldErrors: { 'budget.tokens': 'over_cap' } });
      expect(c.db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE parent_id IS NOT NULL').get<{ n: number }>()?.n).toBe(0);
      expect((await forkWith(c, src, seen(testHash(REWORK)))).workflow.id).toBe('rework');
    });
  });

  const PR = { prUrl: 'https://github.com/team/app/pull/7', branch: 'aidev/le-ba-mui/1-x', sha: '7'.repeat(40) };
  const forkFor = (c: ChatHarness, sessionId: string, target: ForkTarget) => {
    const rt = runtimeOf(c.services);
    if (!rt) throw new Error('chưa gắn runtime');
    return forkSession(c.services, rt, c.router.publish.bind(c.router), { sessionId, request: 'Sửa theo góp ý' }, target);
  };
  it('AC-10-29 (tách): đẩy tiếp vào PR → tách từ commit cuối của PR, lưu `continues`; `onCreated` ghi cùng transaction', async () => {
    const { h: c, gate } = setup([{ id: 'c1', uses: 'git.commit' }, { id: 'ck', uses: 'check' }, { id: 'pr', uses: 'git.pr' }], [C1]);
    const src = await create(c);
    await c.settle();
    const seen: unknown[] = [];
    const s = await forkFor(c, src.id, { sha: PR.sha, continues: PR, onCreated: (id) => seen.push(id, rowOf(c, id)?.parentId) });
    expect(seen).toEqual([s.id, src.id]);
    expect(gate.at(-1)).toMatchObject({ forkSha: PR.sha });
    expect(pinOf(c, s.id)).toMatchObject({ baseSha: PR.sha, continues: PR });
    expect(rowOf(c, s.id)?.request).toBe('Sửa theo góp ý');
    // Mở PR mới từ commit app đẩy lần gần nhất.
    const fresh = await forkFor(c, src.id, { sha: null, continues: null });
    expect(pinOf(c, fresh.id)).toEqual({ ...PIN, baseSha: PUSHED, projectBase: false });
  });

  it('INV-06, R8b: commit lưu để đẩy tiếp khác commit đã tách, hoặc tách từ commit mặc định → không có session nào', async () => {
    const { h: c } = setup([{ id: 'c1', uses: 'git.commit' }, { id: 'ck', uses: 'check' }, { id: 'pr', uses: 'git.pr' }], [C1]);
    const src = await create(c);
    await c.settle();
    const other = { ...PR, sha: '9'.repeat(40) };
    await expect(forkFor(c, src.id, { sha: PR.sha, continues: other })).rejects.toBeTruthy();
    await expect(forkFor(c, src.id, { sha: null, continues: other })).rejects.toBeTruthy();
    expect(c.db.prepare('SELECT count(*) AS n FROM sessions').get<{ n: number }>()?.n).toBe(1);
  });

  it('R7, R8b: branch của PR không phải của chính dev, hoặc `onCreated` lỗi → không có session nào', async () => {
    const { h: c } = setup([{ id: 'c1', uses: 'git.commit' }, { id: 'ck', uses: 'check' }, { id: 'pr', uses: 'git.pr' }], [C1]);
    const src = await create(c);
    await c.settle();
    const count = () => c.db.prepare('SELECT count(*) AS n FROM sessions').get<{ n: number }>()?.n;
    expect(await failure(forkFor(c, src.id, { sha: PR.sha, continues: { ...PR, branch: 'aidev/nguoi-khac/1-x' } }))).toMatchObject({ code: 'conflict', reason: 'pr_not_own_branch' });
    await expect(forkFor(c, src.id, { sha: null, continues: null, onCreated: () => { throw new Error('ghi góp ý lỗi'); } })).rejects.toThrow('ghi góp ý lỗi');
    expect(count()).toBe(1);
  });
});

it('F18 R20, R21: giữ nguyên yêu cầu thì đính kèm được chép sang; đổi yêu cầu thì không', async () => {
  const { h: c } = setup([{ id: 'c', uses: 'git.commit' }], [C1]);
  const sent: { sessionId: string; ids: readonly string[] }[] = [];
  const copied: string[] = [];
  const dropped: string[] = [];
  c.rt.attachments = {
    send: (ids, { sessionId }, write) => write(() => void sent.push({ sessionId, ids })),
    files: () => [], list: () => [], copy: (id) => (copied.push(id), ['01JF000000000000000000000A']), drop: (ids) => void dropped.push(...ids),
  };
  const src = await create(c);
  await c.settle();
  const kept = await fork(c, src.id);
  await forkWith(c, src.id, { request: 'Việc khác' });
  expect(copied).toEqual([src.id]);
  expect(sent).toEqual([{ sessionId: kept.id, ids: ['01JF000000000000000000000A'] }]);
  expect(dropped).toEqual([]);
  // Không tạo được session → bỏ bản vừa chép.
  c.rt.attachments.send = () => { throw new Error('kho'); };
  await expect(fork(c, src.id)).rejects.toThrow('kho');
  expect(dropped).toEqual(['01JF000000000000000000000A']);
});
