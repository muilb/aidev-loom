// T-06-20 (phần lõi): `AgentTurnRequest.outputSchema` tới provider; `resumeSessionId` tiếp tục phiên của lượt trước
// trong cùng step run, usage trừ mốc của phiên đó (02 §5) — dùng cho lượt thử lại `output_invalid` (F06 R7).
import type { AgentTurnRequest, AgentTurnResult, StepType } from '../src/runner/index.ts';
import type { AgentResolution } from '../src/session/index.ts';
import { afterEach, describe, expect, it } from 'vitest';
import { type ChatHarness, chatHarness } from './helpers/chat-harness.ts';
import { TEST_AGENT_STEP, fail, reply, scriptedProvider } from './helpers/fake-agent.ts';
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

type Req = Omit<AgentTurnRequest, 'role' | 'profile' | 'maxTurns' | 'timeoutMin' | 'continueSession'> & Partial<AgentTurnRequest>;

/** Bước gọi lượt 1 rồi lượt 2 (dựng từ kết quả lượt 1); chỉ chạy ở bước `onStep` (bước khác qua ngay). */
function retryStep(second: (first: AgentTurnResult) => Req, o: { onStep?: string; first?: Partial<AgentTurnRequest> } = {}): StepType {
  return {
    ...TEST_AGENT_STEP,
    async run(ctx) {
      if (o.onStep && ctx.step.id !== o.onStep) return { status: 'passed', output: {} };
      const base = { role: 'assistant', profile: 'chat' as const, maxTurns: 5, timeoutMin: 1, continueSession: false, outputSchema: SCHEMA };
      const first = await ctx.agents.run({ ...base, prompt: 'lượt 1', ...o.first });
      const res = await ctx.agents.run({ ...base, ...second(first) });
      return res.ok ? { status: 'passed', output: {} } : { status: 'failed', reason: 'step_failed', findings: [], message: res.message };
    },
  };
}
const sdkOf = (r: AgentTurnResult) => (r.ok ? r.sdkSessionId : '');
const resets = () => h?.committed.filter((e) => e.type === 'chat_context_reset') ?? [];

describe('runner — output_schema và resume trong step run (T-06-20)', () => {
  it('resume trả session_not_found → chạy lại ở phiên mới với freshPrompt, không chat_context_reset, bước không lỗi', async () => {
    h = chatHarness({ agentStep: retryStep((r) => ({ prompt: 'sửa lại', resumeSessionId: sdkOf(r), freshPrompt: 'đề bài + lỗi' })) });
    h.fake.push(() => reply('một', { sdk: 'sdk-S' }), fail('session_not_found'), () => reply('ba', { sdk: 'sdk-T' }));
    const s = await h.create('x', { projectId: PROJECT_ID });
    await h.settle();
    expect(h.fake.inputs).toHaveLength(3);
    expect(h.fake.inputs[1]).toMatchObject({ prompt: 'sửa lại', resumeSessionId: 'sdk-S' });
    expect(h.fake.inputs[2]).toMatchObject({ prompt: 'đề bài + lỗi' });
    expect(h.fake.inputs[2]).not.toHaveProperty('resumeSessionId');
    expect(resets()).toEqual([]);
    // Bước qua (workflow chat chờ tin tiếp theo), không `config_error`.
    expect(h.row(s.id)).toMatchObject({ state: 'waiting', stateReason: null });
  });

  it('resume mà provider trả phiên khác (mất ngữ cảnh) → không dùng lượt đó, chạy lại với freshPrompt; không chat_context_reset', async () => {
    h = chatHarness({ agentStep: retryStep((r) => ({ prompt: 'sửa lại', resumeSessionId: sdkOf(r), freshPrompt: 'đề bài + lỗi' })) });
    h.fake.push(() => reply('một', { sdk: 'sdk-S' }), () => reply('hai', { sdk: 'sdk-KHAC' }), () => reply('ba', { sdk: 'sdk-T' }));
    await h.create('x', { projectId: PROJECT_ID });
    await h.settle();
    expect(h.fake.inputs).toHaveLength(3);
    expect(h.fake.inputs[2]).toMatchObject({ prompt: 'đề bài + lỗi' });
    expect(h.fake.inputs[2]).not.toHaveProperty('resumeSessionId');
    expect(resets()).toEqual([]);
  });

  it('phiên của provider khác → lượt chạy ở phiên mới của provider mình, với freshPrompt', async () => {
    const other = scriptedProvider('other');
    const resolve = (role: string): AgentResolution => ({ ok: true, ref: { provider: role === 'planner' ? 'other' : 'fake', model: 'm' }, skipped: [], rest: [] });
    h = chatHarness({
      resolve, providers: [scriptedProvider('fake'), other],
      agentStep: retryStep((r) => ({ role: 'planner', prompt: 'sửa lại', resumeSessionId: sdkOf(r), freshPrompt: 'đề bài + lỗi' }), { onStep: 'plan' }),
    });
    h.fake.push(() => reply('một', { sdk: 'sdk-S' }));
    await h.call('session.create', { workflowId: 'ticket', params: { ticket: 'WEB-1' }, projectId: PROJECT_ID });
    await h.settle();
    expect(other.inputs).toHaveLength(1);
    expect(other.inputs[0]).toMatchObject({ prompt: 'đề bài + lỗi' });
    expect(other.inputs[0]).not.toHaveProperty('resumeSessionId');
  });

  it('bước continueSession bỏ qua resumeSessionId (chat resume theo phiên của chat), dùng prompt chứ không freshPrompt', async () => {
    h = chatHarness({ agentStep: retryStep((r) => ({ prompt: 'tin chat', continueSession: true, resumeSessionId: sdkOf(r), freshPrompt: 'không dùng' })) });
    h.fake.push(() => reply('một', { sdk: 'sdk-S' }), () => reply('hai', { sdk: 'sdk-C' }));
    await h.create('x', { projectId: PROJECT_ID });
    await h.settle();
    expect(h.fake.inputs).toHaveLength(2);
    expect(h.fake.inputs[1]?.prompt.endsWith('tin chat')).toBe(true);
    expect(h.fake.inputs[1]?.prompt).not.toContain('không dùng');
    expect(h.fake.inputs[1]).not.toHaveProperty('resumeSessionId');
  });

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

  it('guard của lượt: chỉ có outputSchema mới cho StructuredOutput, ở cả project và không project (profile none); tool khác vẫn bị chặn', async () => {
    for (const projectId of [PROJECT_ID, undefined]) {
      for (const outputSchema of [SCHEMA, undefined]) {
        const got: string[] = [];
        h = chatHarness({ agentStep: {
          ...TEST_AGENT_STEP,
          async run(ctx) {
            await ctx.agents.run({ role: 'assistant', profile: 'chat', prompt: 'x', maxTurns: 5, timeoutMin: 1, continueSession: false, ...(outputSchema ? { outputSchema } : {}) });
            return { status: 'passed', output: {} };
          },
        } });
        h.fake.push(async function* (input) {
          for (const tool of ['StructuredOutput', 'Bash', 'WebFetch']) got.push((await input.toolGuard?.({ tool, input: {} }))?.decision ?? 'không có guard');
          yield* reply('xong');
        });
        await h.create('x', projectId ? { projectId } : {});
        await h.settle();
        expect(got).toEqual([outputSchema ? 'pass' : 'deny', 'deny', 'deny']);
        h.dispose();
      }
    }
    h = undefined;
  });
});
