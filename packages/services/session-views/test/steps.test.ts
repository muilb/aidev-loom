// T-03-09: `session.steps` (F03 R2) — dải bước từ snapshot + step run mới nhất + `loop_counters` + `decisions`.
import { ApiFailure, WorkflowSchema, type SessionDetail, type StepResult, type StepView, type Workflow } from '@aidev/contracts';
import { chatHarness, harness, PROJECT_ID, TEST_AGENT_STEP, type ChatHarness, type Harness } from '@aidev/kernel/testing';
import type { StepType } from '@aidev/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { registerStepsViewHandlers } from '../src/steps.ts';
import { registerSessionViewHandlers } from '../src/index.ts';

let ch: ChatHarness | undefined;
let h: Harness | undefined;
afterEach(() => {
  ch?.dispose();
  h?.db.close();
  ch = undefined;
  h = undefined;
});

function workflow(steps: unknown[]): Workflow {
  return WorkflowSchema.parse({ schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'optional' }, steps });
}

/** Step type `test.script`: kết quả theo hàng đợi của từng bước (hết hàng → passed). */
function scriptStep(results: Record<string, StepResult[]>): StepType {
  return {
    id: 'test.script',
    parseConfig: (raw) => raw ?? {},
    defaults: { timeoutMin: 1, resumable: false, writes: false },
    run: (ctx) => Promise.resolve(results[ctx.step.id]?.shift() ?? { status: 'passed', output: { ok: true } }),
  };
}

const failed = (): StepResult => ({ status: 'failed', reason: 'step_failed', findings: [] });
type Item = Omit<StepView, 'durationMs'> & { durationMs: number | null };
const steps = async (x: { call: Harness['call'] }, sessionId: string) => (await x.call<{ items: Item[] }>('session.steps', { sessionId })).items;

/** Chạy workflow thật qua runner (provider / bước giả) rồi đọc dải bước. */
async function runFlow(wf: Workflow, results: Record<string, StepResult[]>) {
  ch = chatHarness({
    workflows: [wf],
    agentStep: TEST_AGENT_STEP,
    extraSteps: [scriptStep(results)],
    register: (x) => registerStepsViewHandlers(x.router),
  });
  const { session } = await ch.call<{ session: SessionDetail }>('session.create', { workflowId: 'flow', request: 'sửa lỗi', projectId: PROJECT_ID });
  await ch.settle();
  return { id: session.id, items: await steps(ch, session.id) };
}

const LOOP = [
  { id: 'a', uses: 'test.script' },
  { id: 'b', uses: 'test.script', when: 'steps.a.output.ok == false' },
  { id: 'code', uses: 'test.script' },
  { id: 'test', uses: 'test.script', on_fail: { goto: 'code', max_attempts: 3, feedback: 'none' } },
  { id: 'after', uses: 'test.script' },
];

describe('service-session-views/steps — session.steps qua runner thật (T-03-09, F03 R2)', () => {
  it('thứ tự snapshot; when sai → skipped (có step run); goto → attempts của step run mới nhất, ↺ n/max ở bước đích', async () => {
    const { id, items } = await runFlow(workflow(LOOP), { test: [failed()] });
    expect(ch?.row(id).state).toBe('succeeded');
    expect(items.map((s) => [s.stepId, s.state, s.attempts, s.loop])).toEqual([
      ['a', 'passed', 1, null],
      ['b', 'skipped', 1, null],
      ['code', 'passed', 2, { count: 1, max: 3 }],
      ['test', 'passed', 2, null],
      ['after', 'passed', 1, null],
    ]);
    // Step run mới nhất của mỗi bước (id lớn nhất), không phải lần chạy đầu.
    const latest = ch?.db.prepare("SELECT id FROM step_runs WHERE session_id = ? AND step_id = 'code' ORDER BY id DESC LIMIT 1").get<{ id: string }>(id)?.id;
    expect(items[2]?.lastStepRunId).toBe(latest);
    for (const s of items) {
      expect(s).toMatchObject({ uses: 'test.script', auto: false, decision: null });
      expect(s.durationMs).toBeGreaterThanOrEqual(0);
    }
  });

  it('hết lượt goto → bước đích ↺ 3/3 (max_attempts không tính lần đầu), bước sau chưa chạy → not_started, không step run', async () => {
    const { id, items } = await runFlow(workflow(LOOP), { test: Array.from({ length: 4 }, failed) });
    expect(ch?.row(id).state).toBe('failed');
    expect(items.find((s) => s.stepId === 'code')).toMatchObject({ state: 'passed', attempts: 4, loop: { count: 3, max: 3 } });
    expect(items.find((s) => s.stepId === 'test')).toMatchObject({ state: 'failed', attempts: 4, loop: null });
    expect(items.find((s) => s.stepId === 'after')).toEqual({
      stepId: 'after', uses: 'test.script', auto: false, state: 'not_started', attempts: 0, durationMs: null, lastStepRunId: null, loop: null, decision: null,
    });
  });
});

// ───────────── Dữ liệu ghi tay: decide, policy, bước đang chạy, nhiều cạnh goto, INV-11 ─────────────

const SESSION = '01JF0000000000000000000S01';
let runSeq = 0;
let snapSeq = 0;

function seed(wf: Workflow): Harness {
  h = harness();
  registerStepsViewHandlers(h.router);
  // Lõi cache snapshot theo hash (bất biến, INV-04) → mỗi test một hash riêng.
  const hash = `snap-${++snapSeq}`;
  h.db.prepare('INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES (?, ?, 1)')
    .run(hash, JSON.stringify({ isolationLevel: 'A', source: 'built-in', workflow: wf }));
  h.db.prepare(`INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, created_at, updated_at)
    VALUES (?, 1, ?, 't', '{}', 'running', 1, 1)`).run(SESSION, hash);
  runSeq = 0;
  return h;
}

function addRun(x: Harness, stepId: string, state: string, t: { start?: number | null; end?: number | null } = {}): string {
  runSeq++;
  const id = `01JF00000000000000000R${String(runSeq).padStart(4, '0')}`;
  const n = x.db.prepare('SELECT COUNT(*) AS n FROM step_runs WHERE session_id = ? AND step_id = ?').get<{ n: number }>(SESSION, stepId)?.n ?? 0;
  x.db.prepare(`INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state, started_at, ended_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?)`)
    .run(id, SESSION, stepId, n + 1, state, t.start === undefined ? 1000 : t.start, t.end === undefined ? 1500 : t.end);
  return id;
}

function addDecision(x: Harness, stepRunId: string, label: string | null, probability: number | null, source = 'ai'): void {
  runSeq++;
  x.db.prepare(`INSERT INTO decisions (id, session_id, step_run_id, point, question_hash, question_json, label, probability, source, created_at)
    VALUES (?, ?, ?, 'triage', 'q', '{}', ?, ?, ?, 1)`).run(`01JF00000000000000000D${String(runSeq).padStart(4, '0')}`, SESSION, stepRunId, label, probability, source);
}

describe('service-session-views/steps — dữ liệu ghi tay (T-03-09)', () => {
  it('AC-03-09: bước decide hiện nhãn + xác suất đúng bản ghi decisions của step run mới nhất (không tính lại)', async () => {
    const x = seed(workflow([
      { id: 'triage', uses: 'decide', with: {} },
      { id: 'pick', uses: 'decide', with: {} },
      { id: 'again', uses: 'decide', with: {} },
      { id: 'broken', uses: 'decide', with: {} },
    ]));
    const t1 = addRun(x, 'triage', 'passed');
    addDecision(x, t1, 'feature', 0.86);
    addDecision(x, addRun(x, 'pick', 'passed'), 'bug', null, 'default');
    // Lần chạy cũ có quyết định, lần chạy mới (đang chạy lại) chưa có → không hiện nhãn cũ.
    addDecision(x, addRun(x, 'again', 'passed'), 'old', 0.7);
    addRun(x, 'again', 'running', { end: null });
    // Quyết định lỗi (không có nhãn) → null, không làm hỏng cả query.
    addDecision(x, addRun(x, 'broken', 'failed'), null, null, 'error');
    const items = await steps(x, SESSION);
    expect(items.map((s) => [s.stepId, s.decision])).toEqual([
      ['triage', { label: 'feature', probability: 0.86 }],
      ['pick', { label: 'bug', probability: null }],
      ['again', null],
      ['broken', null],
    ]);
    expect(items[2]).toMatchObject({ state: 'running', attempts: 2, durationMs: null });
    expect(items[0]?.durationMs).toBe(500);
  });

  it('chỉ bước decide mới có decision: bước khác có bản ghi decisions gắn step run (ví dụ approval) → null', async () => {
    const x = seed(workflow([
      { id: 'approve', uses: 'check', with: {} },
      { id: 'triage', uses: 'decide', with: {} },
    ]));
    addDecision(x, addRun(x, 'approve', 'passed'), 'feature', 0.9, 'human');
    addDecision(x, addRun(x, 'triage', 'passed'), 'bug', 0.6);
    const items = await steps(x, SESSION);
    expect(items.map((s) => [s.stepId, s.decision])).toEqual([
      ['approve', null],
      ['triage', { label: 'bug', probability: 0.6 }],
    ]);
  });

  it('bước policy (kernel chèn trước git.pr) có auto: true; bước khác auto: false', async () => {
    const x = seed(workflow([
      { id: 'test', uses: 'check', with: { checks: ['unit'] } },
      { id: 'policy', uses: 'policy', with: {} },
      { id: 'pr', uses: 'git.pr', with: {} },
    ]));
    addRun(x, 'test', 'passed');
    const items = await steps(x, SESSION);
    expect(items.map((s) => [s.stepId, s.uses, s.auto, s.state])).toEqual([
      ['test', 'check', false, 'passed'], ['policy', 'policy', true, 'not_started'], ['pr', 'git.pr', false, 'not_started'],
    ]);
  });

  it('F03 R12: nhiều cạnh goto về cùng bước → cạnh đã goto nhiều nhất, hoà thì cạnh của bước đứng sau; chưa goto lần nào → ↺ 0/max', async () => {
    const x = seed(workflow([
      { id: 'code', uses: 'check', with: {} },
      { id: 'lint', uses: 'check', with: {}, on_fail: { goto: 'code', max_attempts: 2, feedback: 'none' } },
      { id: 'test', uses: 'check', with: {}, on_fail: { goto: 'code', max_attempts: 5, feedback: 'none' } },
      { id: 'fmt', uses: 'check', with: {} },
      { id: 'review', uses: 'check', with: {}, on_fail: { goto: 'fmt', max_attempts: 4, feedback: 'none' } },
      { id: 'final', uses: 'check', with: {}, on_fail: { goto: 'fmt', max_attempts: 6, feedback: 'none' } },
    ]));
    x.db.prepare("INSERT INTO loop_counters (session_id, from_step_id, to_step_id, count) VALUES (?, 'lint', 'code', 2), (?, 'test', 'code', 1)").run(SESSION, SESSION);
    const items = await steps(x, SESSION);
    expect(items.map((s) => [s.stepId, s.loop])).toEqual([
      ['code', { count: 2, max: 2 }], ['lint', null], ['test', null], ['fmt', { count: 0, max: 6 }], ['review', null], ['final', null],
    ]);
  });

  it('INV-11: 30 bước, mỗi bước 20 step run (600 dòng) → 30 dòng, mỗi dòng là step run mới nhất', async () => {
    const ids = Array.from({ length: 30 }, (_, i) => `s${i}`);
    const x = seed(workflow(ids.map((id) => ({ id, uses: 'check', with: {} }))));
    const last = new Map<string, string>();
    for (let r = 0; r < 20; r++) for (const id of ids) last.set(id, addRun(x, id, r === 19 ? 'passed' : 'failed'));
    const items = await steps(x, SESSION);
    expect(items).toHaveLength(30);
    expect(items.every((s) => s.state === 'passed' && s.attempts === 20 && s.lastStepRunId === last.get(s.stepId))).toBe(true);
  });

  it('engine-host nối qua registerSessionViewHandlers: session.steps có handler (cả khi chưa nối module session)', async () => {
    h = harness();
    registerSessionViewHandlers(h.router);
    expect(h.handlers.has('session.steps')).toBe(true);
  });

  it('session không tồn tại → not_found', async () => {
    const x = seed(workflow([{ id: 'a', uses: 'check', with: {} }]));
    const err = await steps(x, '01JF0000000000000000000S99').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiFailure);
    expect((err as ApiFailure).error.code).toBe('not_found');
  });
});
