// T-04-12: budget session (02 §14.2, INV-09) — kiểm trước lượt và sau `usage`, `budget_exceeded`, `session.resume` tăng budget.
import type { AgentEvent, AgentRunInput, SessionDetail } from '@aidev/contracts';
import { ApiFailure, DEFAULT_DECISION_BUDGET as decisions } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { exhausted, overCap, overrun, raiseBudget } from '../src/budget/index.ts';
import { chatState, latestStepRun } from '../src/runner/index.ts';
import { chatHarness, type ChatHarness } from './helpers/chat-harness.ts';
import { reply } from './helpers/fake-agent.ts';

let ch: ChatHarness;
afterEach(() => ch?.dispose());

/** Lượt phát `call` 100 token mỗi lần cho tới khi bị huỷ (agent "nói mãi"). */
function chatty(maxCalls = 50) {
  return async function* (input: AgentRunInput): AsyncIterable<AgentEvent> {
    for (let i = 0; i < maxCalls; i++) {
      if (input.signal.aborted) {
        yield { type: 'error', code: 'aborted', message: 'aborted', retryable: false };
        return;
      }
      yield { type: 'usage', scope: 'call', input: 100, output: 0, cacheRead: 0, cacheWrite: 0 };
      await Promise.resolve();
    }
    yield* reply('xong', { total: { input: maxCalls * 100, output: 0 } });
  };
}

const events = (type: string) => ch.committed.filter((e) => e.type === type);
const resume = (sessionId: string, extra: Record<string, unknown> = {}) =>
  ch.call<{ session: SessionDetail }>('session.resume', { sessionId, ...extra });

describe('kernel/budget — hàm thuần', () => {
  it('exhausted: trước lượt — đã dùng ≥ trần; minutes null = không giới hạn', () => {
    const b = { tokens: 1000, turns: 3, minutes: null };
    expect(exhausted(b, { tokens: 999, turns: 2, minutes: 999 })).toBeNull();
    expect(exhausted(b, { tokens: 1000, turns: 0, minutes: 0 })).toMatchObject({ field: 'tokens' });
    expect(exhausted(b, { tokens: 0, turns: 3, minutes: 0 })).toMatchObject({ field: 'turns' });
    expect(exhausted({ ...b, minutes: 5 }, { tokens: 0, turns: 0, minutes: 5 })).toMatchObject({ field: 'minutes' });
  });

  it('overrun: giữa lượt — usage đã ghi + phần của lượt > trần', () => {
    const b = { tokens: 1000, turns: 3, minutes: 10 };
    expect(overrun(b, { tokens: 900, minutes: 0 }, 100, 0)).toBeNull();
    expect(overrun(b, { tokens: 900, minutes: 0 }, 101, 0)).toMatchObject({ field: 'tokens', used: 1001 });
    expect(overrun(b, { tokens: 0, minutes: 9 }, 0, 1.5)).toMatchObject({ field: 'minutes' });
  });

  it('raiseBudget: chỉ tăng, ≤ trần truyền vào; không đổi → null; minutes đang không giới hạn không đặt lại được', () => {
    const cur = { tokens: 300_000, turns: 40, minutes: null };
    const cap = { tokens: 2_000_000, turns: 200, minutes: 240 };
    expect(raiseBudget(cur, { tokens: 500_000 }, cap)).toEqual({ tokens: 500_000, turns: 40, minutes: null });
    expect(raiseBudget(cur, { tokens: 300_000 }, cap)).toBeNull();
    expect(() => raiseBudget(cur, { tokens: 100_000 }, cap)).toThrow(ApiFailure);
    expect(() => raiseBudget(cur, { tokens: 3_000_000 }, cap)).toThrow(ApiFailure);
    expect(() => raiseBudget(cur, { minutes: 60 }, cap)).toThrow(ApiFailure);
  });

  it('F12 R9: raiseBudget theo trần đang đặt — nâng trần thì nhận, đúng bằng trần thì nhận, gửi lại giá trị cũ khi trần đã hạ không phải lỗi', () => {
    const cur = { tokens: 2_000_000, turns: 40, minutes: 60 };
    const cap = { tokens: 5_000_000, turns: 100, minutes: 90 };
    expect(raiseBudget(cur, { tokens: 5_000_000, minutes: 90 }, cap)).toEqual({ tokens: 5_000_000, turns: 40, minutes: 90 });
    const low = { tokens: 1_000_000, turns: 100, minutes: 90 };
    expect(raiseBudget(cur, { tokens: 2_000_000, turns: 50 }, low)).toEqual({ tokens: 2_000_000, turns: 50, minutes: 60 });
    const error = (input: Parameters<typeof raiseBudget>[1]) => {
      try {
        raiseBudget(cur, input, low);
      } catch (e) {
        return (e as ApiFailure).error;
      }
      throw new Error('không ném lỗi');
    };
    expect(error({ tokens: 2_000_001 })).toMatchObject({ code: 'validation_failed', reason: 'budget_over_cap', fieldErrors: { 'budget.tokens': 'over_cap' } });
    expect(error({ turns: 30 })).toMatchObject({ code: 'validation_failed', fieldErrors: { 'budget.turns': 'decrease' } });
    expect(error({ turns: 30 }).reason).toBeUndefined();
    expect([overCap(null, 1), overCap(1, null), overCap(1, 1), overCap(2, 1)]).toEqual([false, false, false, true]);
  });
});

describe('kernel/budget — chat chạm trần (T-04-12)', () => {
  it('AC-06-04 / INV-09: budget còn ít, lượt dùng vượt → lượt bị dừng ngay sau usage vượt, failed: budget_exceeded, event action ask', async () => {
    ch = chatHarness();
    const s = await ch.create('a', { budget: { tokens: 1000 } });
    ch.fake.push(chatty());
    await ch.settle();
    const row = ch.row(s.id);
    expect(row).toMatchObject({ state: 'failed', stateReason: 'budget_exceeded', resumable: 1 });
    // INV-09: vượt trần không quá một lần gọi model (100 token) — lượt bị dừng ở call thứ 11
    expect(row.usage.tokens).toBe(1100);
    expect(ch.fake.inputs[0]?.signal.aborted).toBe(true);
    expect(events('budget_exceeded')).toEqual([
      expect.objectContaining({ sessionId: s.id, payload: expect.objectContaining({ action: 'ask', field: 'tokens' }) }),
    ]);
    expect(ch.db.prepare('SELECT error_code AS e FROM agent_turns').all()).toEqual([{ e: 'budget_exceeded' }]);
  });

  it('kiểm trước lượt: trần lượt đã hết → không gọi provider', async () => {
    ch = chatHarness();
    const s = await ch.create('a', { budget: { turns: 1 } });
    await ch.settle();
    await ch.submit(s.id, 'b');
    await ch.settle();
    expect(ch.fake.inputs).toHaveLength(1);
    expect(ch.row(s.id)).toMatchObject({ state: 'failed', stateReason: 'budget_exceeded' });
    expect(events('budget_exceeded').at(-1)?.payload).toMatchObject({ action: 'ask', field: 'turns' });
  });

  it('AC-04-10 / F04 R9: "Tăng budget và tiếp tục" → session.resume({budget}) ghi budget_changed {reason: ask}, về waiting(input), lượt bị dừng không chạy lại', async () => {
    ch = chatHarness();
    const s = await ch.create('a', { budget: { tokens: 1000 } });
    ch.fake.push(chatty());
    await ch.settle();
    const { session } = await resume(s.id, { budget: { tokens: 5000 } });
    expect(session.budget.tokens).toBe(5000);
    await ch.settle();
    expect(ch.row(s.id)).toMatchObject({ state: 'waiting', waitingFor: 'input' });
    expect(ch.fake.inputs).toHaveLength(1);
    expect(events('budget_changed')).toEqual([
      expect.objectContaining({ actor: 'user', payload: { from: { tokens: 1000, turns: 40, minutes: null, decisions }, to: { tokens: 5000, turns: 40, minutes: null, decisions }, reason: 'ask' } }),
    ]);
    expect(chatState(latestStepRun(ch.db, s.id, 'chat'))).toMatchObject({ turns: 1, pendingInput: null });
    await ch.submit(s.id, 'tiếp');
    await ch.settle();
    expect(ch.fake.inputs).toHaveLength(2);
    expect(ch.row(s.id)).toMatchObject({ state: 'waiting', waitingFor: 'input' });
  });

  it('AC-04-10: tăng vượt trần app hoặc giảm → validation_failed, session giữ nguyên failed', async () => {
    ch = chatHarness();
    const s = await ch.create('a', { budget: { tokens: 1000 } });
    ch.fake.push(chatty());
    await ch.settle();
    await expect(resume(s.id, { budget: { tokens: 2_000_001 } })).rejects.toMatchObject({ error: { code: 'validation_failed' } });
    await expect(resume(s.id, { budget: { tokens: 500 } })).rejects.toMatchObject({ error: { code: 'validation_failed' } });
    expect(ch.row(s.id)).toMatchObject({ state: 'failed', stateReason: 'budget_exceeded' });
    expect(events('budget_changed')).toEqual([]);
  });

  it('F04 R9 "Kết thúc": không gọi lệnh nào → session giữ failed: budget_exceeded, resume được sau', async () => {
    ch = chatHarness();
    const s = await ch.create('a', { budget: { tokens: 1000 } });
    ch.fake.push(chatty());
    await ch.settle();
    expect(ch.row(s.id)).toMatchObject({ state: 'failed', stateReason: 'budget_exceeded', resumable: 1 });
  });

  it('session.resume: session không failed / không resumable → conflict; fromStepId không có trong workflow → validation_failed', async () => {
    ch = chatHarness();
    const s = await ch.create('a');
    await ch.settle();
    await expect(resume(s.id)).rejects.toMatchObject({ error: { code: 'conflict' } });
    const b = await ch.create('b', { budget: { tokens: 1000 } });
    ch.fake.push(chatty());
    await ch.settle();
    await expect(resume(b.id, { fromStepId: 'other' })).rejects.toMatchObject({ error: { code: 'validation_failed', fieldErrors: { fromStepId: 'unknown_step' } } });
  });
});
