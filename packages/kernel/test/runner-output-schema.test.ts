// T-06-20 (phần lõi): `AgentTurnRequest.outputSchema` tới provider; `resumeSessionId` tiếp tục phiên của lượt trước
// trong cùng step run, usage trừ mốc của phiên đó (02 §5) — dùng cho lượt thử lại `output_invalid` (F06 R7).
import type { AgentTurnResult, StepType } from '../src/runner/index.ts';
import { afterEach, describe, expect, it } from 'vitest';
import { type ChatHarness, chatHarness } from './helpers/chat-harness.ts';
import { TEST_AGENT_STEP, reply } from './helpers/fake-agent.ts';
import { PROJECT_ID } from './helpers/runtime-stub.ts';

let h: ChatHarness | undefined;
afterEach(() => {
  h?.dispose();
  h = undefined;
});

const SCHEMA = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false };

/** Bước gọi hai lượt không phải chat: lượt 2 resume phiên `resume(lượt 1)`. */
function twoTurns(resume: (first: AgentTurnResult) => string): StepType {
  return {
    ...TEST_AGENT_STEP,
    async run(ctx) {
      const base = { role: 'assistant', profile: 'chat' as const, maxTurns: 5, timeoutMin: 1, continueSession: false, outputSchema: SCHEMA };
      const first = await ctx.agents.run({ ...base, prompt: 'lượt 1' });
      const second = await ctx.agents.run({ ...base, prompt: 'sửa lại', resumeSessionId: resume(first) });
      return second.ok ? { status: 'passed', output: {} } : { status: 'failed', reason: 'step_failed', findings: [], message: second.message };
    },
  };
}

describe('runner — output_schema và resume trong step run (T-06-20)', () => {
  it('outputSchema tới provider, giữ phiên trên đĩa; lượt 2 resume phiên lượt 1, usage trừ mốc', async () => {
    h = chatHarness({ agentStep: twoTurns((r) => (r.ok ? r.sdkSessionId : '')) });
    h.fake.push(
      () => reply('một', { sdk: 'sdk-S', total: { input: 100, output: 10 } }),
      () => reply('hai', { sdk: 'sdk-S', total: { input: 250, output: 30 } }),
    );
    const s = await h.create('x', { projectId: PROJECT_ID });
    await h.settle();
    expect(h.fake.inputs[0]).toMatchObject({ outputSchema: SCHEMA, persistSession: true });
    expect(h.fake.inputs[0]).not.toHaveProperty('resumeSessionId');
    expect(h.fake.inputs[1]).toMatchObject({ prompt: 'sửa lại', resumeSessionId: 'sdk-S', outputSchema: SCHEMA });
    expect(h.row(s.id).usage).toMatchObject({ turns: 2, inputTokens: 250, outputTokens: 30 });
  });

  it('phiên không thuộc step run → lượt chạy ở phiên mới (không resume)', async () => {
    h = chatHarness({ agentStep: twoTurns(() => 'sdk-la') });
    const s = await h.create('x', { projectId: PROJECT_ID });
    await h.settle();
    expect(h.fake.inputs).toHaveLength(2);
    expect(h.fake.inputs[1]).not.toHaveProperty('resumeSessionId');
    expect(h.row(s.id).usage).toMatchObject({ turns: 2, inputTokens: 200 });
  });
});
