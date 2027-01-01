// T-06-03: lỗi của lượt agent — transient thử lại 2 lần, auth / max_turns fail ngay, rate_limited chờ + event, quá 10 phút → quota.
import { AgentStepSchema, type AgentChoice, type AgentStep } from '@aidev/contracts';
import type { AgentTurnRequest, AgentTurnResult, StepContext } from '@aidev/kernel';
import { describe, expect, it } from 'vitest';
import { NO_GATEWAYS } from './helpers/gateways.ts';
import { agentStep, failReason, runTurnWithRetry, type AgentStepConfig } from '../src/index.ts';

const AGENT: AgentChoice = { provider: 'claude', model: 'sonnet' };
const OK: AgentTurnResult = { ok: true, finalText: 'xong', sdkSessionId: 'sdk-1', agent: AGENT };
const err = (code: Extract<AgentTurnResult, { ok: false }>['code'], retryAfterMs?: number): AgentTurnResult => ({
  ok: false, code, message: code, agent: AGENT, ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
});

const CHAT_STEP: AgentStep = AgentStepSchema.parse({
  id: 'chat', uses: 'agent', loop: 'input', with: { role: 'assistant', profile: 'chat', prompt: 'p' },
});
const PLAN_STEP: AgentStep = AgentStepSchema.parse({
  id: 'plan', uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt: 'x', max_turns: 3 },
});

function ctx(step: AgentStep, results: AgentTurnResult[], o: { abortOnSleep?: number } = {}) {
  const calls: AgentTurnRequest[] = [];
  const sleeps: number[] = [];
  const rateLimited: { agent: AgentChoice; waitMs: number }[] = [];
  const ac = new AbortController();
  const c: StepContext<AgentStepConfig> = {
    ...NO_GATEWAYS,
    config: step.with,
    step,
    session: { id: 'S', seq: 1, title: 't', request: 'r', params: {}, iteration: 1, projectId: null },
    project: null,
    stepRunId: 'R',
    attempt: 1,
    iteration: 1,
    cause: 'start',
    turn: { index: 1, input: null },
    agents: {
      run: (req) => {
        calls.push(req);
        return Promise.resolve(results.shift() ?? OK);
      },
      noteRateLimited: (agent, waitMs) => rateLimited.push({ agent, waitMs }),
    },
    signal: ac.signal,
    sleep: (ms) => {
      sleeps.push(ms);
      if (o.abortOnSleep === sleeps.length) ac.abort('cancel');
      return Promise.resolve();
    },
  };
  return { c, calls, sleeps, rateLimited };
}

describe('steps/agent — lỗi lượt (T-06-03)', () => {
  it('AC-06-05: transient 2 lần rồi thành công → passed, 3 lượt (3 bản ghi agent_turns), chờ 10 s rồi 30 s', async () => {
    const t = ctx(PLAN_STEP, [err('transient'), err('transient'), OK]);
    const r = await agentStep.run(t.c);
    expect(r.status).toBe('passed');
    expect(t.calls).toHaveLength(3);
    expect(t.sleeps).toEqual([10_000, 30_000]);
  });

  it('AC-06-05: transient lần thứ 3 → failed (không thử quá 2 lần)', async () => {
    const t = ctx(PLAN_STEP, [err('transient'), err('transient'), err('transient')]);
    const r = await agentStep.run(t.c);
    expect(r).toMatchObject({ status: 'failed', reason: 'step_failed' });
    expect(t.calls).toHaveLength(3);
  });

  it('đứt stream trong lượt không có schema → vẫn thử lại hai lần', async () => {
    const lost: AgentTurnResult = { ok: false, code: 'transient', message: 'stream disconnected before completion', agent: AGENT };
    const t = ctx(PLAN_STEP, [lost, lost, OK]);
    expect((await agentStep.run(t.c)).status).toBe('passed');
    expect(t.calls).toHaveLength(3);
  });

  it('chat: thử lại không ghi lại tin người dùng vào transcript (userText chỉ ở lần đầu)', async () => {
    const t = ctx(CHAT_STEP, [err('transient'), OK]);
    await agentStep.run(t.c);
    expect(t.calls[0]).toHaveProperty('userText', 'p');
    expect(t.calls[1]).not.toHaveProperty('userText');
    expect(t.calls[1]).toMatchObject({ prompt: t.calls[0]?.prompt, continueSession: true });
  });

  it('AC-06-21: auth → failed provider_auth, không thử lại', async () => {
    const t = ctx(PLAN_STEP, [err('auth')]);
    expect(await agentStep.run(t.c)).toMatchObject({ status: 'failed', reason: 'provider_auth' });
    expect(t.calls).toHaveLength(1);
    expect(t.sleeps).toEqual([]);
  });

  it('AC-06-22: max_turns → failed max_turns, không thử lại; maxTurns của bước truyền xuống provider', async () => {
    const t = ctx(PLAN_STEP, [err('max_turns')]);
    expect(await agentStep.run(t.c)).toMatchObject({ status: 'failed', reason: 'max_turns' });
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]?.maxTurns).toBe(3);
  });

  it('02 §5: rate_limited có retryAfterMs → chờ đúng thời gian, event agent_rate_limited, chạy lại lượt', async () => {
    const t = ctx(PLAN_STEP, [err('rate_limited', 120_000), OK]);
    expect(await agentStep.run(t.c)).toMatchObject({ status: 'passed' });
    expect(t.sleeps).toEqual([120_000]);
    expect(t.rateLimited).toEqual([{ agent: AGENT, waitMs: 120_000 }]);
  });

  it('02 §5: rate_limited không có retryAfterMs → 30 s, 60 s, 120 s…; tổng quá 10 phút → quota (agent_quota)', async () => {
    const t = ctx(PLAN_STEP, Array.from({ length: 10 }, () => err('rate_limited')));
    const r = await agentStep.run(t.c);
    expect(t.sleeps).toEqual([30_000, 60_000, 120_000, 240_000, 150_000]);
    expect(t.sleeps.reduce((a, b) => a + b, 0)).toBe(600_000);
    expect(r).toMatchObject({ status: 'failed', reason: 'agent_quota' });
    expect(t.rateLimited).toHaveLength(5);
  });

  it('AC-06-33 (tầng step): quota → fail ngay, không chờ; retryAfterMs vượt phần còn lại của 10 phút → quota', async () => {
    const q = ctx(PLAN_STEP, [err('quota')]);
    expect(await agentStep.run(q.c)).toMatchObject({ status: 'failed', reason: 'agent_quota' });
    expect(q.sleeps).toEqual([]);
    const t = ctx(PLAN_STEP, [err('rate_limited', 500_000), err('rate_limited', 200_000)]);
    const r = await runTurnWithRetry(t.c, { role: 'planner', profile: 'read-only', prompt: 'x', maxTurns: 3, timeoutMin: 5, continueSession: false });
    expect(r).toMatchObject({ ok: false, code: 'quota' });
    expect(t.sleeps).toEqual([500_000]);
  });

  it('bị huỷ trong lúc chờ → không chạy lại lượt', async () => {
    const t = ctx(PLAN_STEP, [err('transient'), OK], { abortOnSleep: 1 });
    const r = await agentStep.run(t.c);
    expect(r).toMatchObject({ status: 'failed' });
    expect(t.calls).toHaveLength(1);
  });

  it('failReason: rate_limited còn sót → agent_quota', () => {
    expect(failReason('rate_limited')).toBe('agent_quota');
    expect(failReason('transient')).toBe('step_failed');
  });
});
