// F06 R5b, 02 §7.2: hai nhánh an toàn của dự phòng lúc chạy — huỷ session khi đang chọn agent kế tiếp, và model không rõ họ.
// Các trường hợp thường: runner-fallback.test.ts.
import { WorkflowSchema, type ModelInfo, type SessionDetail } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { StepType } from '../src/runner/index.ts';
import type { AgentResolution } from '../src/session/index.ts';
import { type ChatHarness, chatHarness } from './helpers/chat-harness.ts';
import { fail, scriptedProvider, TEST_AGENT_STEP } from './helpers/fake-agent.ts';
import { PROJECT_ID } from './helpers/runtime-stub.ts';

let h: ChatHarness | undefined;
afterEach(() => {
  h?.dispose();
  h = undefined;
});

const model = (id: string): ModelInfo => ({ id, family: id, capabilities: { structuredOutput: true, effort: [] }, costTier: 'mid' });
const ref = (m: string) => ({ provider: 'aa', model: m });
type Chosen = Partial<Extract<AgentResolution, { ok: true }>>;

/** Hết hạn mức thì gọi `fallback` đúng một lần rồi chạy lại, như steps/agent. */
const STEP: StepType = {
  ...TEST_AGENT_STEP,
  async run(ctx) {
    const { role, prompt } = ctx.config as { role: string; prompt: string };
    const turn = () => ctx.agents.run({ role, profile: 'read-only', prompt, maxTurns: 5, timeoutMin: 1, continueSession: false });
    let r = await turn();
    if (!r.ok && (await ctx.agents.fallback?.(role, 'quota', false))) r = await turn();
    return r.ok ? { status: 'passed', output: { finalText: r.finalText } } : { status: 'failed', reason: 'agent_quota', findings: [] };
  },
};

/** Chạy lần lượt một bước cho mỗi vai trò. `quota`: thứ tự (từ 0) của lượt báo hết hạn mức. `recheck`: chờ xong mới trả lời lần kiểm lại agent dự phòng. */
async function start(roles: Record<string, Chosen>, quota: number, recheck?: () => Promise<void>) {
  const p = scriptedProvider('aa');
  // `la` không có trong danh sách: không biết họ của nó.
  p.listModels = () => Promise.resolve([model('big'), model('mid'), model('small')]);
  p.push(...Array.from({ length: quota + 1 }, (_, i) => (i === quota ? fail('quota') : () => [{ type: 'done' as const, sdkSessionId: 's', finalText: 'xong' }])));
  const steps = Object.keys(roles).map((role) => ({ id: role, uses: 'agent', with: { role, profile: 'read-only', prompt: role } }));
  const c = chatHarness({
    workflows: [WorkflowSchema.parse({ schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'optional' }, steps })], agentStep: STEP, providers: [p],
    resolve(role, ctx) {
      if (ctx.spec === undefined) return { ok: true, ref: ref('big'), skipped: [], rest: [], ...roles[role] };
      const next: AgentResolution = { ok: true, ref: ctx.spec as ReturnType<typeof ref>, skipped: [], rest: [] };
      // Runtime giả bọc kết quả bằng `Promise.resolve`, nên trả promise cũng được chờ như runtime thật.
      return (recheck ? recheck().then(() => next) : next) as AgentResolution;
    },
  });
  h = c;
  const { session } = await c.call<{ session: SessionDetail }>('session.create', { workflowId: 'flow', request: 'r', projectId: PROJECT_ID });
  return {
    c, id: session.id, ran: () => p.inputs.map((i) => i.model), state: () => c.row(session.id).state,
    switched: () => c.committed.filter((e) => e.type === 'agent_fallback').map((e) => (e.payload as { to: object }).to),
  };
}

function gate(): [opened: Promise<void>, open: () => void] {
  let open = () => {};
  return [new Promise((r) => (open = r)), () => open()];
}

const NEXT = { onUnavailable: 'next' as const };

describe('kernel/runner — dự phòng lúc chạy: huỷ và họ model lạ', () => {
  it('F06 R5b: huỷ session đúng lúc đang kiểm agent kế tiếp → không ghi agent_fallback, không gửi thêm lượt', async () => {
    const [checking, isChecking] = gate();
    const [released, release] = gate();
    const t = await start({ planner: { ...NEXT, rest: [ref('mid')] } }, 0, () => (isChecking(), released));
    await checking;
    await t.c.call('session.cancel', { sessionId: t.id });
    release();
    await t.c.settle();
    expect([t.ran(), t.switched(), t.state()]).toEqual([['big'], [], 'cancelled']);
  });

  it('02 §7.2: không biết họ của model kế tiếp → reviewer bỏ qua mục đó, sang mục biết chắc khác họ', async () => {
    const t = await start({ implementer: {}, reviewer: { ...NEXT, ref: ref('mid'), rest: [ref('la'), ref('small')] } }, 1);
    await t.c.settle();
    expect([t.ran(), t.switched(), t.state()]).toEqual([['big', 'mid', 'small'], [ref('small')], 'succeeded']);
  });

  it('02 §7.2: không biết họ của model bên viết code → reviewer không chuyển sang model nào; `diversity: none` thì chuyển', async () => {
    const reviewer = { ...NEXT, ref: ref('mid'), rest: [ref('small')] };
    const strict = await start({ implementer: { ref: ref('la') }, reviewer }, 1);
    await strict.c.settle();
    expect([strict.switched(), strict.state()]).toEqual([[], 'failed']);
    h?.dispose();
    const loose = await start({ implementer: { ref: ref('la') }, reviewer: { ...reviewer, diversity: 'none' } }, 1);
    await loose.c.settle();
    expect([loose.switched(), loose.state()]).toEqual([[ref('small')], 'succeeded']);
  });
});
