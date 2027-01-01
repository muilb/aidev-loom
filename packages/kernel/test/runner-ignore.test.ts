// T-15-31: `on_fail: ignore` (02 §3.7) — bước phụ hỏng vì lý do nào của chính bước thì session vẫn đi tiếp, kể cả khi là bước cuối.
import { type Db, type StepResult, type StepRunReason, STEP_RUN_REASONS, type SessionDetail, WorkflowSchema } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { StepType } from '../src/runner/index.ts';
import { type ChatHarness, chatHarness } from './helpers/chat-harness.ts';
import { TEST_AGENT_STEP } from './helpers/fake-agent.ts';
import { PROJECT_ID } from './helpers/runtime-stub.ts';

let h: ChatHarness | undefined;
afterEach(() => {
  h?.dispose();
  h = undefined;
});

const agent = (id: string, extra: object = {}, prompt = `làm ${id}`) => ({ id, uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt }, ...extra });
const PHU = { on_fail: 'ignore' };

/** Bước agent giả: bước có tên trong `results` trả đúng kết quả đó, hoặc ném lỗi. */
const agentStep = (results: Record<string, StepResult | Error>): StepType => ({
  ...TEST_AGENT_STEP,
  run: (ctx) => {
    const r = results[ctx.step.id];
    return r instanceof Error ? Promise.reject(r) : Promise.resolve(r ?? { status: 'passed', output: { finalText: 'xong' } });
  },
});

async function run(steps: object[], results: Record<string, StepResult | Error>) {
  h = chatHarness({ workflows: [WorkflowSchema.parse({ schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'optional' }, steps })], agentStep: agentStep(results) });
  const { session } = await h.call<{ session: SessionDetail }>('session.create', { workflowId: 'flow', request: 'sửa', projectId: PROJECT_ID });
  await h.settle();
  const db: Db = h.db;
  const runs = db.prepare('SELECT step_id AS s, state, reason FROM step_runs WHERE session_id = ? ORDER BY id').all<{ s: string; state: string; reason: string | null }>(session.id);
  return { session: h.row(session.id), runs: runs.map((r) => `${r.s}:${r.state}${r.reason ? `:${r.reason}` : ''}`) };
}
const failed = (reason: StepRunReason, more: object = {}): StepResult => ({ status: 'failed', reason, findings: [], ...more });

/** Người hay app dừng, không phải lỗi của bước. */
const STOPPED: readonly StepRunReason[] = ['interrupted'];

describe('on_fail: ignore', () => {
  it.each(STEP_RUN_REASONS.filter((r) => !STOPPED.includes(r)))('AC-15-40: hỏng vì %s → bước giữ lý do, bước sau vẫn chạy, session xong', async (reason) => {
    const { session, runs } = await run([agent('phu', PHU), agent('sau')], { phu: failed(reason) });
    expect(runs).toEqual([`phu:failed:${reason}`, 'sau:passed']);
    expect(session).toMatchObject({ state: 'succeeded', stateReason: null });
  });

  it.each(['agent_quota', 'provider_auth', 'budget_exceeded'] as const)('AC-15-40: là bước cuối mà hỏng vì %s → session vẫn xong', async (reason) => {
    const { session, runs } = await run([agent('lam'), agent('phu', PHU)], { phu: failed(reason) });
    expect(runs).toEqual(['lam:passed', `phu:failed:${reason}`]);
    expect(session.state).toBe('succeeded');
  });

  it('AC-15-40: tiến trình AI chết, bước ném lỗi, hay chữ trong prompt không dựng được → đi tiếp', async () => {
    const died = await run([agent('phu', PHU), agent('sau')], { phu: failed('step_failed', { cutOff: 'died' }) });
    expect([died.session.state, died.runs]).toEqual(['succeeded', ['phu:failed:step_failed', 'sau:passed']]);
    h?.dispose();
    const thrown = await run([agent('phu', PHU), agent('sau')], { phu: new Error('hỏng') });
    expect([thrown.session.state, thrown.runs]).toEqual(['succeeded', ['phu:failed:internal_error', 'sau:passed']]);
    h?.dispose();
    const template = await run([agent('dau'), agent('phu', PHU, 'xem {{ steps.dau.output.khong_co }}'), agent('sau')], {});
    expect([template.session.state, template.runs]).toEqual(['succeeded', ['dau:passed', 'phu:failed:template_error', 'sau:passed']]);
  });

  it('lỗi cùng loại mà không khai ignore, hay khai continue → vẫn dừng như trước', async () => {
    for (const extra of [{}, { on_fail: 'continue' }]) {
      const { session, runs } = await run([agent('phu', extra), agent('sau')], { phu: failed('agent_quota') });
      expect([session.state, runs]).toEqual(['failed', ['phu:failed:agent_quota']]);
      h?.dispose();
    }
  });

  it('bị dừng giữa chừng → session dừng như mọi bước; bước chính đứng sau vẫn chịu đủ luật của nó', async () => {
    const stopped = await run([agent('phu', PHU), agent('sau')], { phu: failed('interrupted') });
    expect([stopped.session.state, stopped.runs]).toEqual(['failed', ['phu:failed:interrupted']]);
    h?.dispose();
    const both = await run([agent('phu', PHU), agent('sau')], { phu: failed('budget_exceeded'), sau: failed('budget_exceeded') });
    expect(both.session).toMatchObject({ state: 'failed', stateReason: 'budget_exceeded' });
  });
});
