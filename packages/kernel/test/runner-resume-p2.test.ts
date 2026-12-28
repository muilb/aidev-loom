// T-06-13: resume / recover Phase 2 (02 §2.5, F03 R1 "Chạy tiếp…") — `fromStepId` (bước dở hoặc đứng trước), `note`
// cho bước agent kế tiếp, `paused`; `loop_counters` không reset; chạy theo snapshot đã lưu (INV-04).
import { WorkflowSchema, type SessionDetail, type StepResult, type Workflow } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { recover } from '../src/recover/index.ts';
import type { StepContext, StepType } from '../src/runner/index.ts';
import { newId } from '../src/session/index.ts';
import { type ChatHarness, chatHarness } from './helpers/chat-harness.ts';
import { TEST_AGENT_STEP } from './helpers/fake-agent.ts';
import { PROJECT_ID } from './helpers/runtime-stub.ts';

let h: ChatHarness | undefined;
afterEach(() => {
  h?.dispose();
  h = undefined;
});

/** Step type `test.script` (resumable): kết quả theo hàng đợi của từng bước (hết hàng → passed). */
function scriptStep(results: Record<string, StepResult[]>, seen: StepContext[]): StepType {
  return {
    id: 'test.script',
    parseConfig: (raw) => raw ?? {},
    defaults: { timeoutMin: 1, resumable: true, writes: false },
    run(ctx) {
      seen.push(ctx);
      return Promise.resolve(results[ctx.step.id]?.shift() ?? { status: 'passed', output: { ok: true } });
    },
  };
}

/** Bước agent giả: ghi ctx, trả `finalText` cố định. */
function agentStep(seen: StepContext[]): StepType {
  return { ...TEST_AGENT_STEP, run: (ctx) => (seen.push(ctx), Promise.resolve({ status: 'passed', output: { finalText: 'ok' } })) };
}

const fail = (reason: 'step_failed' | 'env_error'): StepResult => ({ status: 'failed', reason, findings: [] });

function workflow(steps: unknown[]): Workflow {
  return WorkflowSchema.parse({ schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'optional' }, steps });
}

const PLAN = { id: 'plan', uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt: 'lập kế hoạch' } };
const CODE = { id: 'code', uses: 'agent', with: { role: 'builder', profile: 'read-only', prompt: 'viết code' } };
const TEST = { id: 'test', uses: 'test.script', on_fail: { goto: 'code', max_attempts: 3, feedback: 'none' } };

async function start(wf: Workflow, results: Record<string, StepResult[]> = {}) {
  const seen: StepContext[] = [];
  h = chatHarness({ workflows: [wf], agentStep: agentStep(seen), extraSteps: [scriptStep(results, seen)] });
  const { session } = await h.call<{ session: SessionDetail }>('session.create', { workflowId: 'flow', request: 'sửa lỗi', projectId: PROJECT_ID });
  await h.settle();
  return { id: session.id, seen, c: h };
}

const resume = (input: Record<string, unknown>) => (h as ChatHarness).call<{ session: SessionDetail }>('session.resume', input);
const ran = (seen: StepContext[]) => seen.map((x) => `${x.step.id}:${x.cause}${x.resumeNote ? `+${x.resumeNote}` : ''}`);
const stepRuns = (id: string) =>
  h?.db.prepare('SELECT step_id AS stepId, state, cause FROM step_runs WHERE session_id = ? ORDER BY id').all<{ stepId: string; state: string; cause: string }>(id) ?? [];
const counters = (id: string) =>
  h?.db.prepare('SELECT from_step_id AS f, to_step_id AS t, count FROM loop_counters WHERE session_id = ?').all<{ f: string; t: string; count: number }>(id);
const note = (id: string) => h?.db.prepare('SELECT resume_note AS n FROM sessions WHERE id = ?').get<{ n: string | null }>(id)?.n;

describe('session.resume Phase 2 (T-06-13)', () => {
  it('AC-03-05 (engine): failed resumable, "Chạy tiếp từ bước code" + ghi chú → queued, bước code mới (cause resume) nhận ghi chú, bước sau không nhận', async () => {
    const { id, seen, c } = await start(workflow([PLAN, CODE, { id: 'test', uses: 'test.script' }]), { test: [fail('env_error')] });
    expect(c.row(id)).toMatchObject({ state: 'failed', resumable: 1 });
    seen.length = 0;
    const { session } = await resume({ sessionId: id, fromStepId: 'code', note: 'đừng sửa file test' });
    expect(session).toMatchObject({ state: 'queued', currentStepId: 'code' });
    const ev = c.committed.filter((e) => e.type === 'session_state' && e.sessionId === id).at(-1);
    expect(ev?.payload).toMatchObject({ from: 'failed', to: 'queued', cause: 'resume', fromStepId: 'code', note: true });
    expect(JSON.stringify(ev?.payload)).not.toContain('đừng sửa');
    await c.settle();
    expect(ran(seen)).toEqual(['code:resume+đừng sửa file test', 'test:resume']);
    expect(c.row(id).state).toBe('succeeded');
    expect(note(id)).toBeNull();
    expect(stepRuns(id).filter((r) => r.stepId === 'plan')).toHaveLength(1);
  });

  it('02 §2.5: ghi chú chờ bước AGENT kế tiếp — chạy lại từ bước thường thì bước đó không nhận, bước agent sau nó nhận', async () => {
    const { id, seen, c } = await start(
      workflow([{ id: 'prep', uses: 'test.script' }, CODE, { id: 'test', uses: 'test.script' }]), { test: [fail('env_error')] },
    );
    seen.length = 0;
    await resume({ sessionId: id, fromStepId: 'prep', note: 'ghi chú' });
    await c.settle();
    expect(ran(seen)).toEqual(['prep:resume', 'code:resume+ghi chú', 'test:resume']);
  });

  it('fromStepId đứng sau bước dở / không có → validation_failed, session giữ nguyên', async () => {
    const { id, c } = await start(workflow([PLAN, { id: 'test', uses: 'test.script' }, CODE]), { test: [fail('env_error')] });
    await expect(resume({ sessionId: id, fromStepId: 'code' })).rejects.toMatchObject({
      error: { code: 'validation_failed', fieldErrors: { fromStepId: 'after_current' } },
    });
    await expect(resume({ sessionId: id, fromStepId: 'nope' })).rejects.toMatchObject({ error: { fieldErrors: { fromStepId: 'unknown_step' } } });
    expect(c.row(id)).toMatchObject({ state: 'failed', resumable: 1 });
    expect(note(id)).toBeNull();
  });

  it('paused → resume (Tiếp tục) về queued và chạy tiếp từ ranh giới bước', async () => {
    const { id, seen, c } = await start(workflow([PLAN, CODE]));
    expect(c.row(id).state).toBe('succeeded');
    // Dựng lại session đang paused ở ranh giới trước `code` (như runner-pause): bước code chưa chạy.
    c.db.prepare(`DELETE FROM step_runs WHERE session_id = ? AND step_id = 'code'`).run(id);
    c.db.prepare(`UPDATE sessions SET state = 'paused', pause_reason = 'user', resumable = 1, ended_at = NULL, current_step_id = 'code' WHERE id = ?`).run(id);
    seen.length = 0;
    const { session } = await resume({ sessionId: id });
    expect(session).toMatchObject({ state: 'queued', pauseReason: null });
    await c.settle();
    expect(ran(seen)).toEqual(['code:start']);
    expect(c.row(id).state).toBe('succeeded');
  });

  it('INV-18 (một phần): recover + resume không reset loop_counters; goto sau resume đếm tiếp', async () => {
    const { id, seen, c } = await start(workflow([CODE, TEST]), { test: [fail('step_failed'), fail('env_error'), fail('step_failed')] });
    expect(counters(id)).toEqual([{ f: 'test', t: 'code', count: 1 }]);
    expect(c.row(id)).toMatchObject({ state: 'failed', resumable: 1 });
    // Giả lập crash khi bước test đang chạy: step run running + session running của executor đã chết.
    c.db.prepare(`UPDATE sessions SET state = 'running' WHERE id = ?`).run(id);
    c.db.prepare('INSERT INTO leases (session_id, executor_id, acquired_at) VALUES (?, ?, 0)').run(id, 'exec-dead');
    c.db.prepare(`INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, cause, state, started_at) VALUES (?, ?, 'test', 9, 2, 'resume', 'running', 0)`).run(newId(c.services.now()), id);
    recover(c.services, 'exec-test');
    expect(stepRuns(id).at(-1)).toMatchObject({ stepId: 'test', state: 'failed' });
    expect(c.row(id)).toMatchObject({ state: 'failed', stateReason: 'interrupted', resumable: 1 });
    expect(counters(id)).toEqual([{ f: 'test', t: 'code', count: 1 }]);
    seen.length = 0;
    await resume({ sessionId: id });
    await c.settle();
    // test trượt lần nữa → goto code (đếm 2), vòng sau qua hết.
    expect(counters(id)).toEqual([{ f: 'test', t: 'code', count: 2 }]);
    expect(ran(seen)).toEqual(['test:resume', 'code:goto', 'test:start']);
    expect(c.row(id).state).toBe('succeeded');
  });

  it('INV-04: resume chạy theo snapshot đã lưu — sửa workflow sau khi tạo session không ảnh hưởng', async () => {
    const wf = workflow([CODE, { id: 'test', uses: 'test.script' }]);
    const { id, seen, c } = await start(wf, { test: [fail('env_error')] });
    const snap = c.db.prepare('SELECT workflow_snapshot AS s FROM sessions WHERE id = ?').get<{ s: string }>(id)?.s;
    (wf.steps[0] as unknown as { with: { prompt: string } }).with.prompt = 'prompt đã sửa';
    seen.length = 0;
    await resume({ sessionId: id, fromStepId: 'code' });
    await c.settle();
    expect((seen[0]?.config as { prompt: string }).prompt).toBe('viết code');
    expect(c.db.prepare('SELECT workflow_snapshot AS s FROM sessions WHERE id = ?').get<{ s: string }>(id)?.s).toBe(snap);
  });
});
