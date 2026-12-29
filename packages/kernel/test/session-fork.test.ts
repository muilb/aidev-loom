// T-10-12 (F10 R8, AC-10-08; 02 §2.4): `session.fork` — nguồn phải ở trạng thái cuối, session mới cùng / khác workflow,
// `parent_id` = nguồn, base = `pushedSha` (đã PR) hoặc commit cuối engine ghi nhận, chưa commit → base của nguồn. Cổng
// project giả ghi lại yêu cầu (`forkSha`, `base`); tiền kiểm git thật với `{forkSha}` ở `services/project` + `adapters/git`.
import { ApiFailure, WorkflowSchema, type SessionDetail, type Workflow, type WorkspacePin } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { decisionLedger } from '../src/decider/index.ts';
import type { StepType } from '../src/runner/index.ts';
import type { ProjectGatePinRequest, SessionWorktreePort } from '../src/session/index.ts';
import { type ChatHarness, chatHarness } from './helpers/chat-harness.ts';
import { CHAT_WORKFLOW, PROJECT_ID } from './helpers/runtime-stub.ts';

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

function setup(src: unknown[], commits: (string | null)[] = [], decisionCalls?: () => number) {
  const gate: ProjectGatePinRequest[] = [];
  h = chatHarness({
    workflows: [flow('build', src), flow('review', [{ id: 'c', uses: 'git.commit' }], { title: 'Review' }), CHAT_WORKFLOW],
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
const fork = async (c: ChatHarness, sessionId: string, workflowId?: string) =>
  (await c.call<{ session: SessionDetail }>('session.fork', { sessionId, ...(workflowId ? { workflowId } : {}) })).session;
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
});
