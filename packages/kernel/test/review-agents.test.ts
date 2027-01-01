// T-07-05 (F07 R5, 02 §7.2): mỗi reviewer của bước `review` có agent riêng, khoá `<bước>#<thứ tự>` trong snapshot; dự phòng lúc chạy
// chỉ đổi agent của reviewer đó. Luật `diversity` lúc chọn: service-agents/test/agents-resolve.
import { ReviewStepWithSchema, WorkflowSchema, reviewerKey, type ModelInfo, type SessionDetail, type TranscriptEntry } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { StepType } from '../src/runner/index.ts';
import type { AgentResolution, KernelRuntime } from '../src/session/index.ts';
import { type ChatHarness, chatHarness } from './helpers/chat-harness.ts';
import { fail, scriptedProvider, TEST_AGENT_STEP } from './helpers/fake-agent.ts';
import { PROJECT_ID } from './helpers/runtime-stub.ts';

let h: ChatHarness | undefined;
afterEach(() => {
  h?.dispose();
  h = undefined;
});

const ref = (provider: string, m: string) => ({ provider, model: m });
const model = (id: string, family = id): ModelInfo => ({ id, family, capabilities: { structuredOutput: true, effort: [] }, costTier: 'mid' });
const CODE = { id: 'code', uses: 'agent', with: { role: 'implementer', profile: 'read-only', prompt: 'x' } };
const review = (id: string, w: object = {}) => ({ id, uses: 'review', with: w });

/** Bước `review` giả: mỗi reviewer một lượt theo khoá, hết hạn mức thì gọi dự phòng như bước thật sẽ làm. */
const REVIEW: StepType = {
  id: 'review', parseConfig: (raw) => ReviewStepWithSchema.parse(raw), defaults: { timeoutMin: 60, resumable: true, writes: false },
  async run(ctx) {
    for (const i of (ctx.config as { reviewers: unknown[] }).reviewers.keys()) {
      const role = reviewerKey(ctx.step.id, i);
      for (;;) {
        const r = await ctx.agents.run({ role, profile: 'read-only', prompt: role, maxTurns: 5, timeoutMin: 1, continueSession: false });
        if (r.ok) break;
        if (r.code !== 'quota' || !(await ctx.agents.fallback?.(role, r.code))) return { status: 'failed', reason: 'step_failed', findings: [], message: r.message };
      }
    }
    return { status: 'passed', output: {} };
  },
};

/** Bước `agent` có gọi dự phòng, như steps/agent. */
const AGENT: StepType = {
  ...TEST_AGENT_STEP,
  async run(ctx) {
    const { role, prompt } = ctx.config as { role: string; prompt: string };
    for (;;) {
      const r = await ctx.agents.run({ role, profile: 'read-only', prompt, maxTurns: 5, timeoutMin: 1, continueSession: false });
      if (r.ok) return { status: 'passed', output: { finalText: r.finalText } };
      if (r.code !== 'quota' || !(await ctx.agents.fallback?.(role, r.code))) return { status: 'failed', reason: 'step_failed', findings: [] };
    }
  },
};

type Ctx = Parameters<KernelRuntime['agents']['resolve']>[1];
type Picked = Partial<Extract<AgentResolution, { ok: true }>> | null;

/** `picks`: kết quả lần lượt của mỗi lần chọn lúc tạo session, theo vai trò; null = không mục nào dùng được. */
function setup(steps: object[], picks: Record<string, Picked[]>, quota: { aa?: number; bb?: number } = {}, step = REVIEW) {
  const asked: [string, Ctx][] = [];
  const a = Object.assign(scriptedProvider('aa'), { listModels: () => Promise.resolve([model('big'), model('mid'), model('small')]) });
  const b = Object.assign(scriptedProvider('bb'), { listModels: () => Promise.resolve([model('other'), model('twin', 'mid')]) });
  a.push(...Array.from({ length: quota.aa ?? 0 }, () => fail('quota')));
  b.push(...Array.from({ length: quota.bb ?? 0 }, () => fail('quota')));
  const c = chatHarness({
    workflows: [WorkflowSchema.parse({ schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'optional' }, workspace: 'none', steps })],
    providers: [a, b], agentStep: AGENT, extraSteps: [step], bases: { sec: 'reviewer' },
    snapshotSources: { customRoles: (_s, ids) => Promise.resolve(ids.includes('sec') ? [{ id: 'sec', base: 'reviewer', label: 'Sec' }] : []) },
    resolve(role, ctx) {
      asked.push([role, ctx]);
      // Kiểm lại một mục của chuỗi lúc chạy: `spec` là đúng một mục, không có danh sách để so.
      if (ctx.implementers === undefined) return { ok: true, ref: ctx.spec as { provider: string; model: string }, skipped: [], rest: [] };
      const p = picks[role]?.shift();
      return p === null ? { ok: false, skipped: [{ ref: ref('aa', 'big'), reason: 'diversity' }] } : { ok: true, ref: ref('aa', 'big'), skipped: [], rest: [], ...p };
    },
  });
  h = c;
  const create = () => c.call<{ session: SessionDetail }>('session.create', { workflowId: 'flow', request: 'r', projectId: PROJECT_ID });
  const agents = (hash: string) => JSON.parse(c.db.prepare('SELECT agents_json AS a FROM workflow_snapshots WHERE hash = ?').get<{ a: string }>(hash)?.a ?? '{}') as Record<string, unknown>;
  const turns = () => c.db.prepare('SELECT t.provider AS p, t.model AS m FROM agent_turns t ORDER BY t.rowid').all<{ p: string; m: string }>().map((t) => `${t.p}/${t.m}`);
  const payloads = (type: string) => c.committed.filter((e) => e.type === type).map((e) => e.payload);
  return { c, asked, create, agents, turns, payloads };
}

describe('T-07-05: chọn agent cho từng reviewer lúc tạo session', () => {
  it('AC-07-10 (phần chọn): reviewer chọn sau implementer dù bước đứng trước; reviewer sau nhận agent của reviewer trước; snapshot theo khoá, kèm vai trò thật', async () => {
    const t = setup([review('soat', { reviewers: [{ agent: ['bb/other', 'aa/mid'] }, { role: 'sec' }], diversity: 'provider' }), CODE], {
      reviewer: [{ ref: ref('bb', 'other') }], sec: [{ ref: ref('aa', 'small') }],
    });
    const { session } = await t.create();
    expect(t.asked.map(([role, c]) => [role, c.implementers, c.peers, c.diversity])).toEqual([
      ['implementer', [], undefined, undefined],
      ['reviewer', [ref('aa', 'big')], [], 'provider'],
      ['sec', [ref('aa', 'big')], [ref('bb', 'other')], 'provider'],
    ]);
    expect(t.asked.map(([, c]) => c.spec)).toEqual([undefined, [ref('bb', 'other'), ref('aa', 'mid')], undefined]);
    expect(t.agents(session.workflow.hash)).toMatchObject({
      implementer: { ref: ref('aa', 'big') }, 'soat#1': { role: 'reviewer', ref: ref('bb', 'other') }, 'soat#2': { role: 'sec', ref: ref('aa', 'small') },
    });
  });

  it('F07 §4: bước không ghi reviewers → một reviewer của vai trò gốc; không ghi diversity → không đè mức của vai trò; hai bước review không so với nhau', async () => {
    const t = setup([CODE, review('r1'), review('r2')], { reviewer: [{ ref: ref('bb', 'other') }, { ref: ref('bb', 'other') }] });
    const { session } = await t.create();
    expect(t.asked.slice(1).map(([role, c]) => [role, c.peers, 'diversity' in c])).toEqual([['reviewer', [], false], ['reviewer', [], false]]);
    expect(Object.keys(t.agents(session.workflow.hash)).sort()).toEqual(['implementer', 'r1#1', 'r2#1']);
  });

  it('AC-07-11 (phần chọn): reviewer không chọn được → không tạo session, agentErrors chỉ rõ reviewer thứ mấy; mục hỏng không đem ra so', async () => {
    const t = setup([CODE, review('soat', { reviewers: [{}, { role: 'sec' }] })], { reviewer: [null] });
    await expect(t.create()).rejects.toMatchObject({ error: { code: 'validation_failed', reason: 'agent_unavailable', agentErrors: { 'soat#1': [{ ref: ref('aa', 'big'), reason: 'diversity' }] } } });
    expect(t.asked.at(-1)?.[1].peers).toEqual([]);
    expect(t.c.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual({ n: 0 });
  });
});

describe('T-07-05: dự phòng lúc chạy theo từng reviewer', () => {
  const NEXT = { onUnavailable: 'next' as const };

  it('02 §7.2: chỉ reviewer hết hạn mức đổi agent; bỏ mục cùng family với implementer hoặc trùng model với reviewer kia; event có vai trò thật và khoá', async () => {
    const t = setup([CODE, review('soat', { reviewers: [{}, {}] })], {
      implementer: [{ ref: ref('aa', 'big') }],
      reviewer: [{ ...NEXT, ref: ref('bb', 'other'), rest: [ref('aa', 'big'), ref('aa', 'mid'), ref('bb', 'twin')] }, { ref: ref('aa', 'mid') }],
    }, { bb: 1 });
    await t.create();
    await t.c.settle();
    // `aa/big` = implementer; `aa/mid` là reviewer thứ hai, dù reviewer đó chưa chạy; `bb/twin` cùng family `mid` với nó thì được.
    expect(t.turns()).toEqual(['aa/big', 'bb/other', 'bb/twin', 'aa/mid']);
    expect(t.payloads('agent_fallback')).toEqual([{ role: 'reviewer', from: ref('bb', 'other'), to: ref('bb', 'twin'), reason: 'quota', reviewer: 'soat#1' }]);
    expect(t.c.committed.filter((e) => e.type === 'agent_turn').map((e) => e.actor)).toEqual(['agent:implementer', 'agent:reviewer', 'agent:reviewer', 'agent:reviewer']);
  });

  it('T-07-21: hai reviewer cùng hết hạn mức một lúc → chuyển lần lượt, không cùng nhận một model', async () => {
    const both: StepType = { ...REVIEW, run: async (ctx) => {
      await Promise.all(['soat#1', 'soat#2'].map((role) => ctx.agents.fallback?.(role, 'quota')));
      return { status: 'passed', output: {} };
    } };
    const rest = [ref('bb', 'twin'), ref('aa', 'small')];
    const t = setup([CODE, review('soat', { reviewers: [{}, {}] })], { reviewer: [{ ...NEXT, ref: ref('bb', 'other'), rest }, { ...NEXT, ref: ref('aa', 'mid'), rest }] }, {}, both);
    await t.create();
    await t.c.settle();
    expect(t.payloads('agent_fallback')).toMatchObject([{ reviewer: 'soat#1', to: rest[0] }, { reviewer: 'soat#2', to: rest[1] }]);
  });

  it('F07 R1b (T-07-09): lời báo của app nằm ở mục mở lượt, có trần', async () => {
    const said: StepType = { ...REVIEW, run: async (ctx) => {
      await ctx.agents.run({ role: 'soat#1', profile: 'read-only', prompt: 'p', maxTurns: 1, timeoutMin: 1, continueSession: false, notes: ['bỏ a.pem', ...Array.from({ length: 25 }, () => 'x'.repeat(2000))] });
      return { status: 'passed', output: {} };
    } };
    const t = setup([review('soat')], {}, {}, said);
    const { session } = await t.create();
    await t.c.settle();
    const page = await t.c.call<{ items: TranscriptEntry[] }>('session.transcript', { sessionId: session.id });
    const notes = page.items.flatMap((e) => (e.item.type === 'turn' ? (e.item.notes ?? []) : []));
    expect([notes.length, notes[0], notes[1]?.length]).toEqual([20, 'bỏ a.pem', 1200]);
  });

  it('02 §7.2: diversity none bỏ so với implementer, không bỏ so với reviewer cùng bước', async () => {
    const t = setup([CODE, review('soat', { reviewers: [{}, {}], diversity: 'none' })], {
      reviewer: [{ ...NEXT, ref: ref('bb', 'other'), rest: [ref('aa', 'mid'), ref('aa', 'big')], diversity: 'none' }, { ref: ref('aa', 'mid'), diversity: 'none' }],
    }, { bb: 1 });
    await t.create();
    await t.c.settle();
    expect(t.turns()).toEqual(['aa/big', 'bb/other', 'aa/big', 'aa/mid']);
  });

  it('02 §7.2: implementer không chuyển sang agent trùng với một reviewer của bước review', async () => {
    const t = setup([CODE, review('soat')], {
      implementer: [{ ...NEXT, ref: ref('aa', 'big'), rest: [ref('aa', 'mid'), ref('aa', 'small')] }], reviewer: [{ ref: ref('bb', 'twin') }],
    }, { aa: 1 });
    await t.create();
    await t.c.settle();
    expect(t.turns()).toEqual(['aa/big', 'aa/small', 'bb/twin']);
    expect(t.payloads('agent_fallback')).toEqual([{ role: 'implementer', from: ref('aa', 'big'), to: ref('aa', 'small'), reason: 'quota' }]);
  });
});
