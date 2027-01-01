// T-06-14: budget của session workflow (02 §14.2, INV-09 phần không-fanout) — kiểm trước mỗi lượt agent và sau mỗi
// `usage` ở mọi bước; vượt → lượt bị dừng, session `failed: budget_exceeded` (resumable); `on_fail` không áp; thời gian
// chờ rate limit nằm ngoài lượt nên không tính `minutes`.
import { WorkflowSchema, type AgentEvent, type AgentRunInput, type SessionDetail, type Workflow } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { StepType } from '../src/runner/index.ts';
import { chatHarness, type ChatHarness } from './helpers/chat-harness.ts';
import { TEST_AGENT_STEP, reply } from './helpers/fake-agent.ts';
import { PROJECT_ID } from './helpers/runtime-stub.ts';

let ch: ChatHarness | undefined;
afterEach(() => {
  ch?.dispose();
  ch = undefined;
});

const MIN = 60_000;
const RATE_LIMITED: AgentEvent[] = [
  { type: 'usage', scope: 'call', input: 10, output: 0, cacheRead: 0, cacheWrite: 0 },
  { type: 'error', code: 'rate_limited', message: 'chậm lại', retryable: true, retryAfterMs: 30 * MIN },
];

function workflow(steps: unknown[], budget?: Record<string, number>): Workflow {
  return WorkflowSchema.parse({ schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'optional' }, ...(budget ? { budget } : {}), steps });
}

const agent = (id: string, extra: Record<string, unknown> = {}) =>
  ({ id, uses: 'agent', with: { role: 'implementer', profile: 'read-only', prompt: `làm ${id}` }, ...extra });

/** Lượt phát `call` 100 token cho tới khi bị huỷ. */
async function* chatty(input: AgentRunInput): AsyncIterable<AgentEvent> {
  for (let i = 0; i < 50; i++) {
    if (input.signal.aborted) {
      yield { type: 'error', code: 'aborted', message: 'aborted', retryable: false };
      return;
    }
    yield { type: 'usage', scope: 'call', input: 100, output: 0, cacheRead: 0, cacheWrite: 0 };
    await Promise.resolve();
  }
  yield* reply('xong', { total: { input: 5000, output: 0 } });
}

/** Lượt kéo dài `minutes` phút đồng hồ (đồng hồ giả) rồi phát `events`; bị huỷ sau `usage` đầu → `aborted`. */
function lasting(minutes: number, events: AgentEvent[] = reply('xong')) {
  return async function* (input: AgentRunInput): AsyncIterable<AgentEvent> {
    if (ch) ch.clock.t += minutes * MIN;
    for (const e of events) {
      await Promise.resolve();
      yield e;
      if (e.type === 'usage' && input.signal.aborted) {
        yield { type: 'error', code: 'aborted', message: 'aborted', retryable: false };
        return;
      }
    }
  };
}

/**
 * Bước agent thử lại `rate_limited` như steps/agent (F06 R5): chờ ngoài lượt rồi chạy lại. `ctx.sleep` của runner thật
 * chờ theo đồng hồ máy, nên ở đây "chờ" bằng cách đẩy đồng hồ giả lên `waitMin` phút.
 */
function retryingAgent(waitMin: number): StepType {
  return {
    ...TEST_AGENT_STEP,
    async run(ctx) {
      for (;;) {
        const r = await ctx.agents.run({ role: 'implementer', profile: 'read-only', prompt: 'làm', maxTurns: 10, timeoutMin: 60, continueSession: false });
        if (r.ok) return { status: 'passed', output: { finalText: r.finalText } };
        if (r.code !== 'rate_limited') return { status: 'failed', reason: r.code === 'budget_exceeded' ? 'budget_exceeded' : 'step_failed', findings: [] };
        if (r.agent) ctx.agents.noteRateLimited(r.agent, waitMin * MIN);
        if (ch) ch.clock.t += waitMin * MIN;
      }
    },
  };
}

async function start(wf: Workflow, agentStep?: StepType): Promise<string> {
  ch = chatHarness({ workflows: [wf], ...(agentStep ? { agentStep } : {}) });
  const { session } = await ch.call<{ session: SessionDetail }>('session.create', { workflowId: 'flow', request: 'sửa lỗi', projectId: PROJECT_ID });
  return session.id;
}

const stepRuns = (id: string) =>
  ch?.db.prepare('SELECT step_id AS step, state, reason FROM step_runs WHERE session_id = ? ORDER BY id').all<{ step: string; state: string; reason: string | null }>(id);
const budgetEvents = () => ch?.committed.filter((e) => e.type === 'budget_exceeded').map((e) => e.payload);

describe('kernel/budget — session workflow (T-06-14)', () => {
  it('INV-09: kiểm trước lượt ở bước sau — trần lượt đã hết → không gọi provider, failed: budget_exceeded, resumable, event action fail', async () => {
    const id = await start(workflow([agent('plan'), agent('code')], { turns: 1 }));
    await ch?.settle();
    expect(ch?.fake.inputs).toHaveLength(1);
    expect(stepRuns(id)).toEqual([
      { step: 'plan', state: 'passed', reason: null },
      { step: 'code', state: 'failed', reason: 'budget_exceeded' },
    ]);
    expect(ch?.row(id)).toMatchObject({ state: 'failed', stateReason: 'budget_exceeded', resumable: 1 });
    expect(budgetEvents()).toEqual([expect.objectContaining({ action: 'fail', field: 'turns' })]);
  });

  it('INV-09: lượt của bước workflow vượt token giữa chừng → dừng ngay sau usage vượt (quá trần không quá một lần gọi model)', async () => {
    const id = await start(workflow([agent('plan'), agent('code')], { tokens: 1000 }));
    ch?.fake.push(() => reply('kế hoạch', { total: { input: 300, output: 0 } }), chatty);
    await ch?.settle();
    const row = ch?.row(id);
    expect(row).toMatchObject({ state: 'failed', stateReason: 'budget_exceeded', resumable: 1 });
    expect(row?.usage.tokens).toBe(1100);
    expect(ch?.fake.inputs[1]?.signal.aborted).toBe(true);
    expect(budgetEvents()).toEqual([expect.objectContaining({ action: 'fail', field: 'tokens' })]);
  });

  it('INV-09: bước không resumable (defaults.resumable false) vẫn để session resumable khi budget_exceeded (02 §14.2)', async () => {
    const id = await start(workflow([agent('plan'), agent('code')], { turns: 1 }), { ...TEST_AGENT_STEP, defaults: { ...TEST_AGENT_STEP.defaults, resumable: false } });
    await ch?.settle();
    expect(ch?.row(id)).toMatchObject({ state: 'failed', stateReason: 'budget_exceeded', resumable: 1 });
  });

  it('bước không resumable trượt vì lý do khác → session không resumable (đối chứng cho ca trên)', async () => {
    const id = await start(workflow([agent('code')]), { ...TEST_AGENT_STEP, defaults: { ...TEST_AGENT_STEP.defaults, resumable: false } });
    ch?.fake.push(() => [{ type: 'error', code: 'internal', message: 'hỏng', retryable: false }]);
    await ch?.settle();
    expect(ch?.row(id)).toMatchObject({ state: 'failed', resumable: 0 });
  });

  it('INV-09: session.resume với budget người đặt cao hơn → bước bị dừng chạy lại, session đi tiếp tới succeeded', async () => {
    const id = await start(workflow([agent('plan'), agent('code')], { turns: 1 }));
    await ch?.settle();
    expect(ch?.row(id)).toMatchObject({ state: 'failed', stateReason: 'budget_exceeded', resumable: 1 });
    await ch?.call('session.resume', { sessionId: id, budget: { turns: 5 } });
    await ch?.settle();
    expect(ch?.row(id).state).toBe('succeeded');
    expect(ch?.fake.inputs).toHaveLength(2);
    expect(stepRuns(id)).toEqual([
      { step: 'plan', state: 'passed', reason: null },
      { step: 'code', state: 'failed', reason: 'budget_exceeded' },
      { step: 'code', state: 'passed', reason: null },
    ]);
    expect(ch?.committed.filter((e) => e.type === 'budget_changed')).toHaveLength(1);
  });

  it('INV-09: budget_exceeded không đi theo on_fail: goto / continue không áp, bộ đếm vòng lặp không tăng', async () => {
    const id = await start(workflow([
      agent('code'),
      agent('review', { on_fail: { goto: 'code', max_attempts: 3, feedback: 'none' } }),
      agent('after', { on_fail: 'continue' }),
    ], { tokens: 1000 }));
    ch?.fake.push(() => reply('code', { total: { input: 900, output: 0 } }), chatty);
    await ch?.settle();
    expect(stepRuns(id)).toEqual([
      { step: 'code', state: 'passed', reason: null },
      { step: 'review', state: 'failed', reason: 'budget_exceeded' },
    ]);
    expect(ch?.db.prepare('SELECT COUNT(*) AS n FROM loop_counters').get<{ n: number }>()?.n).toBe(0);
    expect(ch?.row(id).state).toBe('failed');
  });

  it('T-15-31, INV-09: bước phụ (on_fail: ignore) vượt token giữa lượt → lượt bị dừng, session đi tiếp; bước agent sau không được gọi AI thêm', async () => {
    const id = await start(workflow([agent('code'), agent('phu', { on_fail: 'ignore' }), agent('sau')], { tokens: 1000 }));
    ch?.fake.push(() => reply('code', { total: { input: 300, output: 0 } }), chatty);
    await ch?.settle();
    expect(stepRuns(id)).toEqual([
      { step: 'code', state: 'passed', reason: null },
      { step: 'phu', state: 'failed', reason: 'budget_exceeded' },
      { step: 'sau', state: 'failed', reason: 'budget_exceeded' },
    ]);
    expect(ch?.row(id)).toMatchObject({ state: 'failed', stateReason: 'budget_exceeded', resumable: 1 });
    expect([ch?.fake.inputs.length, ch?.row(id).usage.tokens]).toEqual([2, 1100]);
  });

  it('T-15-31: bước phụ ở cuối vượt token giữa lượt → session vẫn xong', async () => {
    const id = await start(workflow([agent('code'), agent('phu', { on_fail: 'ignore' })], { tokens: 1000 }));
    ch?.fake.push(() => reply('code', { total: { input: 300, output: 0 } }), chatty);
    await ch?.settle();
    expect([ch?.row(id).state, stepRuns(id)?.[1]]).toEqual(['succeeded', { step: 'phu', state: 'failed', reason: 'budget_exceeded' }]);
  });

  it('INV-09: phút chỉ tính thời gian trong lượt: chờ rate limit 30 phút giữa hai lượt không tính vào budget.minutes', async () => {
    const id = await start(workflow([agent('code')], { minutes: 10 }), retryingAgent(30));
    ch?.fake.push(lasting(2, RATE_LIMITED), lasting(1));
    await ch?.settle();
    const row = ch?.row(id);
    expect(row?.state).toBe('succeeded');
    expect(row?.usage.minutes).toBe(3);
    expect(row?.usage.turns).toBe(2);
    expect(ch?.committed.filter((e) => e.type === 'agent_rate_limited')).toHaveLength(1);
  });

  it('INV-09: phút: lượt kéo dài quá trần → dừng sau usage kế tiếp, failed: budget_exceeded field minutes', async () => {
    const id = await start(workflow([agent('code')], { minutes: 5 }));
    ch?.fake.push(lasting(6));
    await ch?.settle();
    expect(ch?.row(id)).toMatchObject({ state: 'failed', stateReason: 'budget_exceeded', resumable: 1 });
    expect(budgetEvents()).toEqual([expect.objectContaining({ action: 'fail', field: 'minutes' })]);
  });
});
