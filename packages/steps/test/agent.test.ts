import { AgentStepSchema, type AgentStep } from '@aidev/contracts';
import type { AgentTurnRequest, AgentTurnResult, StepContext } from '@aidev/kernel';
import { describe, expect, it } from 'vitest';
import { NO_GATEWAYS } from './helpers/gateways.ts';
import { BUILTIN_STEP_TYPES, agentStep, failReason, type AgentStepConfig } from '../src/index.ts';

const CHAT_STEP: AgentStep = AgentStepSchema.parse({
  id: 'chat', uses: 'agent', loop: 'input', with: { role: 'assistant', profile: 'chat', prompt: '{{ session.request }}' },
});
const PLAN_STEP: AgentStep = AgentStepSchema.parse({
  id: 'plan', uses: 'agent', timeout: 5, with: { role: 'planner', profile: 'read-only', prompt: 'x', effort: 'high', max_turns: 3 },
});

const OK: AgentTurnResult = { ok: true, finalText: 'xin chào', sdkSessionId: 'sdk-1', agent: { provider: 'fake', model: 'm' } };

function ctx(step: AgentStep, over: Partial<Omit<StepContext<AgentStepConfig>, 'config'>> & { result?: AgentTurnResult; config?: Partial<AgentStepConfig> } = {}) {
  const calls: AgentTurnRequest[] = [];
  const c: StepContext<AgentStepConfig> = {
    ...NO_GATEWAYS,
    config: { ...step.with, ...(over.config ?? {}) },
    step,
    session: { id: 'S', seq: 1, title: 't', request: 'r', params: {}, iteration: 1, projectId: null },
    project: null,
    stepRunId: 'R',
    attempt: 1,
    iteration: 1,
    cause: 'start',
    turn: over.turn ?? { index: 1, input: null },
    agents: {
      run: (req) => {
        calls.push(req);
        return Promise.resolve(over.result ?? OK);
      },
      noteRateLimited: () => {},
    },
    signal: new AbortController().signal,
    sleep: () => Promise.resolve(),
  };
  return { c, calls };
}

describe('steps/agent (T-06-01)', () => {
  it('đăng ký: id agent, parseConfig theo AgentStepWithSchema', () => {
    expect(BUILTIN_STEP_TYPES.find((t) => t.id === 'agent')).toBe(agentStep); // đủ danh sách Phase 2: skeleton.test.ts
    expect(() => agentStep.parseConfig({ role: 'assistant', profile: 'chat' })).toThrow();
    expect(agentStep.parseConfig({ role: 'assistant', profile: 'chat', prompt: 'p' })).toMatchObject({ prompt: 'p' });
  });

  it('chat lượt 1: prompt đã render, tiếp tục phiên, ghi tin người dùng; output theo F06 R7', async () => {
    const { c, calls } = ctx(CHAT_STEP, { config: { prompt: 'giải thích auth' } });
    const r = await agentStep.run(c);
    expect(r).toEqual({ status: 'passed', output: { finalText: 'xin chào', sdkSessionId: 'sdk-1', filesChanged: [] } });
    expect(calls[0]).toMatchObject({ role: 'assistant', profile: 'chat', prompt: 'giải thích auth', continueSession: true, userText: 'giải thích auth' });
  });

  it('chat lượt sau: prompt = tin nhắn người dùng (F04 R3)', async () => {
    const { c, calls } = ctx(CHAT_STEP, { turn: { index: 3, input: 'còn logout?' } });
    await agentStep.run(c);
    expect(calls[0]).toMatchObject({ prompt: 'còn logout?', userText: 'còn logout?' });
  });

  it('AC-04-04: lượt đầu bị Dừng trước khi xong, người dùng gửi tin mới → prompt = tin mới (không lặp request gốc)', async () => {
    const { c, calls } = ctx(CHAT_STEP, { turn: { index: 1, input: 'thôi, làm cách khác' } });
    await agentStep.run(c);
    expect(calls[0]).toMatchObject({ prompt: 'thôi, làm cách khác', userText: 'thôi, làm cách khác' });
  });

  it('bước thường: effort, max_turns, timeout; không tiếp tục phiên, không có userText', async () => {
    const { c, calls } = ctx(PLAN_STEP);
    await agentStep.run(c);
    expect(calls[0]).toMatchObject({ effort: 'high', maxTurns: 3, timeoutMin: 5, continueSession: false });
    expect(calls[0]).not.toHaveProperty('userText');
  });

  it('AC-06-23: cùng vai trò + profile ở hai session khác → systemAppend giống hệt từng byte, không chứa id / đường dẫn', async () => {
    const a = ctx(CHAT_STEP, { config: { prompt: 'A' } });
    const b = ctx(CHAT_STEP, { config: { prompt: 'B' } });
    b.c.session = { ...b.c.session, id: 'OTHER', title: 'khác' };
    b.c.project = { id: 'P', name: 'web-shop', path: 'C:/repo/web-shop', readAllow: [] };
    await agentStep.run(a.c);
    await agentStep.run(b.c);
    expect(a.calls[0]?.systemAppend).toBe(b.calls[0]?.systemAppend);
    expect(a.calls[0]?.systemAppend).not.toMatch(/OTHER|web-shop|C:\//);
    expect(b.calls[0]?.prompt).toBe('B');
  });

  it('lỗi provider → step failed với reason 02 §13 (F06 R5)', async () => {
    const { c } = ctx(CHAT_STEP, { result: { ok: false, code: 'auth', message: 'login', agent: null } });
    expect(await agentStep.run(c)).toMatchObject({ status: 'failed', reason: 'provider_auth' });
    expect(failReason('max_turns')).toBe('max_turns');
    expect(failReason('budget_exceeded')).toBe('budget_exceeded');
    expect(failReason('quota')).toBe('agent_quota');
    expect(failReason('model_unavailable')).toBe('agent_model_unavailable');
    expect(failReason('schema')).toBe('output_invalid');
    expect(failReason('internal')).toBe('internal_error');
    expect(failReason('transient')).toBe('step_failed');
  });

  it('prompt_file (chưa hỗ trợ ở Phase 1) → config_error', async () => {
    const step = AgentStepSchema.parse({ id: 'x', uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt_file: 'p.md' } });
    const { c, calls } = ctx(step);
    expect(await agentStep.run(c)).toMatchObject({ status: 'failed', reason: 'config_error' });
    expect(calls).toHaveLength(0);
  });
});
