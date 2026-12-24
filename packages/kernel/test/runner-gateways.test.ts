// T-06-16: gateway của StepContext (02 §4) — runner lấy từ `KernelRuntime.stepGateways` theo từng step run và ghép vào ctx.
import { STEP_GATEWAY_KEYS, type StepGatewayAt, type StepGateways } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { StepContext } from '../src/runner/index.ts';
import { type ChatHarness, chatHarness } from './helpers/chat-harness.ts';
import { TEST_AGENT_STEP } from './helpers/fake-agent.ts';
import { PROJECT_ID, THROWING_GATEWAYS } from './helpers/runtime-stub.ts';

let h: ChatHarness | undefined;
afterEach(() => {
  h?.dispose();
  h = undefined;
});

describe('runner — gateway của StepContext (T-06-16)', () => {
  it('mỗi step run gọi stepGateways với session / step run / project; ctx có đủ checks, git, human, memory, artifacts; decide do lõi giữ khe (T-14-15)', async () => {
    const calls: StepGatewayAt[] = [];
    const seen: StepContext[] = [];
    // Mỗi gateway là một object riêng để so danh tính; phương thức không được gọi (bước agent không dùng).
    const gateways = Object.fromEntries(STEP_GATEWAY_KEYS.map((k) => [k, THROWING_GATEWAYS[k]])) as unknown as StepGateways;
    h = chatHarness({
      stepGateways: (at) => {
        calls.push(at);
        return gateways;
      },
      agentStep: { ...TEST_AGENT_STEP, run: (ctx) => (seen.push(ctx), TEST_AGENT_STEP.run(ctx)) },
    });
    const s = await h.create('xin chào', { projectId: PROJECT_ID });
    await h.settle();
    expect(seen).toHaveLength(1);
    const ctx = seen[0];
    const stepRunId = ctx?.stepRunId;
    expect(calls).toEqual([{ sessionId: s.id, stepRunId, projectId: PROJECT_ID }]);
    for (const k of STEP_GATEWAY_KEYS.filter((x) => x !== 'decide')) expect(ctx?.[k]).toBe(gateways[k]);
    expect(ctx?.decide).not.toBe(gateways.decide);
    expect(() => ctx?.human.outcome('t')).toThrow(/human.outcome/);
    expect(ctx?.feedback).toBeUndefined();
    expect(ctx?.humanFeedback).toBeUndefined();
  });

  it('T-06-55: ctx.agents.model trả thông tin model đã chọn cho vai trò; vai trò không có agent, model không được liệt kê → null', async () => {
    const seen: StepContext[] = [];
    const agentStep = { ...TEST_AGENT_STEP, run: (ctx: StepContext) => (seen.push(ctx), TEST_AGENT_STEP.run(ctx)) };
    h = chatHarness({ agentStep });
    await h.create('xin chào', { projectId: PROJECT_ID });
    await h.settle();
    const agents = seen[0]?.agents;
    expect(await agents?.model?.('assistant')).toMatchObject({ id: 'fake-large' });
    expect(await agents?.model?.('khong-co')).toBeNull();
    h.dispose();
    h = chatHarness({ agentStep, resolve: () => ({ ok: true, ref: { provider: 'fake', model: 'la' }, skipped: [], rest: [] }) });
    await h.create('xin chào', { projectId: PROJECT_ID });
    await h.settle();
    expect(await seen[1]?.agents.model?.('assistant')).toBeNull();
  });
});
