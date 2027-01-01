// INV-12, AC-06-44 (phần lõi): chữ của agent qua bộ lọc ở cửa `ctx.agents`; DB, event và prompt của bước sau dùng cùng một bản.
import { WorkflowSchema, type AgentEvent, type SessionDetail } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentTurnResult, StepType } from '../src/runner/index.ts';
import { type ChatHarness, chatHarness } from './helpers/chat-harness.ts';
import { fail, reply, TEST_AGENT_STEP, type Turn } from './helpers/fake-agent.ts';
import { PROJECT_ID } from './helpers/runtime-stub.ts';

// Khoá giả, ghép lúc chạy để bộ quét khoá của repo không báo.
const KEY = ['sk', 'ant', 'api03', 'GiaGiaGiaGiaGia1234567890'].join('-');

let h: ChatHarness | undefined;
afterEach(() => {
  h?.dispose();
  h = undefined;
});

const flow = WorkflowSchema.parse({
  schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'optional' },
  steps: [
    { id: 'plan', uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt: 'x' } },
    { id: 'code', uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt: 'làm theo: {{steps.plan.output.finalText}}' } },
  ],
});

/** Chạy `flow` tới khi yên; `results` = kết quả từng lượt như bước nhận được. */
async function run(...turns: Turn[]) {
  const results: AgentTurnResult[] = [];
  const step: StepType = {
    ...TEST_AGENT_STEP,
    async run(ctx) {
      const { role, profile, prompt } = ctx.config as { role: string; profile: 'read-only'; prompt: string };
      const r = await ctx.agents.run({ role, profile, prompt, maxTurns: 5, timeoutMin: 1, continueSession: false });
      results.push(r);
      if (!r.ok) return { status: 'failed', reason: 'step_failed', findings: [], message: r.message };
      return { status: 'passed', output: { finalText: r.finalText, ...(r.structured === undefined ? {} : { structured: r.structured }) } };
    },
  };
  const c = (h = chatHarness({ workflows: [flow], agentStep: step }));
  c.fake.push(...turns);
  const { session } = await c.call<{ session: SessionDetail }>('session.create', { workflowId: 'flow', request: 'r', projectId: PROJECT_ID });
  await c.settle();
  return { c, results, id: session.id };
}

/** Mọi dòng của mọi bảng, dạng chữ. */
const wholeDb = (c: ChatHarness): string =>
  JSON.stringify(c.db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all<{ name: string }>().map(({ name }) => c.db.prepare(`SELECT * FROM "${name}"`).all()));

const withDone = (done: Partial<Extract<AgentEvent, { type: 'done' }>>) => () => reply('xong').map((e) => (e.type === 'done' ? { ...e, ...done } : e));

describe('kernel/runner — kết quả của agent qua bộ lọc chữ', () => {
  it('AC-06-44: câu trả lời lưu và đưa sang bước sau là cùng một bản đã lọc', async () => {
    const { c } = await run(() => reply(`dùng ${KEY} để gọi thử`));
    expect(c.fake.inputs.map((i) => i.prompt)).toEqual(['x', 'làm theo: <data source="steps.plan.output.finalText">\ndùng [REDACTED] để gọi thử\n</data>']);
    expect(wholeDb(c)).toContain('dùng [REDACTED] để gọi thử');
    expect(wholeDb(c)).not.toContain(KEY);
  });

  it('structured: che mọi chuỗi ở mọi tầng, cả tên khoá lạ; giữ nguyên hình dạng, số, null và chữ thường', async () => {
    const raw = { verdict: 'pass', score: 3, note: null, items: [{ file: 'src/a.ts', message: `lộ ${KEY}` }], [`k ${KEY}`]: true };
    const { c, results } = await run(withDone({ structured: raw }));
    expect(results[0]).toMatchObject({ ok: true, sdkSessionId: 'sdk-1' });
    expect(results[0]).toHaveProperty('structured', { verdict: 'pass', score: 3, note: null, items: [{ file: 'src/a.ts', message: 'lộ [REDACTED]' }], 'k [REDACTED]': true });
    expect(wholeDb(c)).not.toContain(KEY);
  });

  it('lý do chặn công cụ và lỗi provider ném ra cũng qua bộ lọc', async () => {
    const blocked: AgentEvent[] = [
      { type: 'tool_call', id: 't', name: 'Read', input: { file_path: `/x/${KEY}` } },
      { type: 'tool_blocked', id: 't', name: 'Read', rule: 'readScope', reason: `/x/${KEY} ngoài phạm vi` },
    ];
    const { c, results } = await run(async function* () {
      yield* blocked;
      await Promise.resolve();
      throw new Error(`hỏng với ${KEY}`);
    });
    expect(results[0]).toMatchObject({ ok: false, code: 'internal', message: 'hỏng với [REDACTED]' });
    expect(c.committed.find((e) => e.type === 'tool_blocked')?.payload).toMatchObject({ reason: '/x/[REDACTED] ngoài phạm vi' });
    expect(wholeDb(c)).not.toContain(KEY);
  });

  it('chạy tiếp từ một bước → output của bước trước qua bộ lọc lúc đọc', async () => {
    const { c, id } = await run(() => reply('xong'), fail('transient'));
    c.db.prepare(`UPDATE step_runs SET output_json = ? WHERE session_id = ? AND step_id = 'plan'`).run(JSON.stringify({ finalText: `cũ ${KEY}` }), id);
    await c.call('session.resume', { sessionId: id, fromStepId: 'code' });
    await c.settle();
    expect(c.fake.inputs.at(-1)?.prompt).toContain('cũ [REDACTED]');
    expect(c.fake.inputs.map((i) => i.prompt).join('\n')).not.toContain(KEY);
  });

  it('bước chat: câu trả lời cuối giữ trong trạng thái của bước cũng là bản đã lọc', async () => {
    const c = (h = chatHarness());
    c.fake.push(() => reply(`khoá là ${KEY}`));
    await c.create('hỏi');
    await c.settle();
    expect(wholeDb(c)).toContain('khoá là [REDACTED]');
    expect(wholeDb(c)).not.toContain(KEY);
  });
});
