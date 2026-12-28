// T-14-07 (F14 R19, 02 §14.2, INV-09): ngân sách quyết định của lõi — `DecisionLedger.reserve` thật + `service-decisions` + `decision-fake`
// trên runner và DB đúng migration. Số đếm nằm ở `sessions.usage_json`, trừ ngay lúc gọi nên không phụ thuộc kết quả bước.
import {
  DEFAULT_DECISION_BUDGET, DEFAULT_DECISIONS_APP_SETTINGS, type DecisionAsk, type DecisionOutcome, type DecisionProvider, type SessionDetail,
  type StepResult, WorkflowSchema,
} from '@aidev/contracts';
import { createDecisionProviderRegistry, decisionLedger, type StepType } from '@aidev/kernel';
import { type ChatHarness, chatHarness, PROJECT_ID } from '@aidev/kernel/testing';
import { createDecisionGateway } from '@aidev/service-decisions';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeDecisionProvider, type FakeStep } from '../../providers/decision-fake/src/index.ts';
import { decisionStore } from '../src/index.ts';

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((f) => f()));

const { model, profile, maxStateChars } = DEFAULT_DECISIONS_APP_SETTINGS;
const USAGE = { inputTokens: 900, outputTokens: 61 };
const LIMIT = DEFAULT_DECISION_BUDGET.calls;
/** `first` rồi tới các lượt trả lời bình thường, mỗi lượt tốn `USAGE`. */
const fake = (...first: FakeStep[]) =>
  createFakeDecisionProvider({ model, byQuestion: { triage: { label: 'feature', p: 0.9 } }, script: [...first, ...Array<FakeStep>(100).fill({ usage: USAGE })] });
/** Mỗi `n` một state khác nhau → memo trượt. */
const ask = (n: number, over: Partial<DecisionAsk> = {}): DecisionAsk => ({
  point: 'step:triage', state: [{ title: 'Task', text: `việc ${n}` }],
  question: { type: 'choice', instructions: 'What kind of change?', criteria: { bugfix: 'Fixes behaviour', feature: 'Adds behaviour' } },
  rule: { threshold: 0.85, labels: ['bugfix', 'feature', 'other'] }, onUncertain: { default: 'bugfix' }, ...over,
});
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
type Ask = (a: DecisionAsk) => Promise<DecisionOutcome>;

/** Một bước `test.ask` chạy `run`; bước trả `false` → failed (resume được). */
async function start(provider: DecisionProvider, run: (ask: Ask, h: ChatHarness) => Promise<unknown>, o: { settle?: boolean } = {}) {
  const step: StepType = {
    id: 'test.ask', parseConfig: (raw) => raw ?? {}, defaults: { timeoutMin: 1, resumable: true, writes: false },
    run: async (ctx): Promise<StepResult> =>
      (await run((a) => ctx.decide.ask(a, ctx.signal), h)) === false ? { status: 'failed', reason: 'step_failed', findings: [] } : { status: 'passed', output: {} },
  };
  const h = chatHarness({
    workflows: [WorkflowSchema.parse({ schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'optional' }, steps: [{ id: 'triage', uses: 'test.ask' }] })],
    extraSteps: [step],
  });
  cleanups.push(() => h.dispose());
  const providers = createDecisionProviderRegistry();
  providers.register(provider);
  h.rt.decide = (at) => createDecisionGateway({
    now: h.services.now, providers, ledger: decisionLedger(h.services), teamDenied: () => false, ...decisionStore(h.services, h.rt.home),
    settings: () => ({ project: { mode: 'on', shadow: false }, provider: provider.manifest.id, profile, model, maxStateChars }),
  }, at);
  const create = async () => (await h.call<{ session: SessionDetail }>('session.create', { workflowId: 'flow', request: 'x', projectId: PROJECT_ID })).session.id;
  const id = await create();
  if (o.settle !== false) await h.settle();
  return { h, id, create };
}
const detail = (h: ChatHarness, sessionId: string) => h.call<SessionDetail>('session.get', { sessionId });
const setCalls = (h: ChatHarness, calls: number) =>
  h.db.prepare(`UPDATE sessions SET budget_json = json_set(budget_json, '$.decisions', json_object('calls', ?, 'memoryCalls', 0))`).run(calls);
const causes = (h: ChatHarness, sessionId: string) =>
  h.committed.filter((e) => e.type === 'decision_escalated' && e.sessionId === sessionId).map((e) => (e.payload as { cause: string }).cause);

describe('ngân sách quyết định (T-14-07)', () => {
  it('AC-14-16, INV-09: lần gọi thứ 51 → on_uncertain cause budget + event, provider không bị gọi, session không fail; memo không tính', async () => {
    const p = fake();
    const out: DecisionOutcome[] = [];
    const s = await start(p, async (a) => {
      for (const n of range(1, LIMIT)) out.push(await a(ask(n)));
      out.push(await a(ask(1)), await a(ask(LIMIT + 1)), await a(ask(1))); // memo, lần 51, memo sau khi hết
    });
    expect(LIMIT).toBe(50);
    expect(p.asks).toBe(50);
    expect(out.slice(0, 50).every((o) => o.kind === 'decided' && o.source === 'jev')).toBe(true);
    expect(out.slice(50)).toMatchObject([
      { kind: 'decided', label: 'feature', source: 'memo' }, { kind: 'decided', label: 'bugfix', source: 'default', cause: 'budget' },
      { kind: 'decided', label: 'feature', source: 'memo' },
    ]);
    expect(causes(s.h, s.id)).toEqual(['budget']);
    const d = await detail(s.h, s.id);
    expect(d.state).toBe('succeeded');
    expect(d.budget.decisions).toEqual({ calls: 50, memoryCalls: 10 });
    // Token Jev không cộng vào token agent (R19).
    expect(d.usage).toMatchObject({ tokens: 0, inputTokens: 0, outputTokens: 0, turns: 0, decision: { calls: 50, inputTokens: 50 * 900, outputTokens: 50 * 61 } });
  });

  it('AC-14-16: 60 lượt gọi đồng thời trong một step run → đúng 50 lần tới provider', async () => {
    const p = fake();
    let out: DecisionOutcome[] = [];
    const s = await start(p, async (a) => (out = await Promise.all(range(1, 60).map((n) => a(ask(n))))));
    expect(p.asks).toBe(50);
    expect(out.filter((o) => o.kind === 'decided' && o.cause === 'budget')).toHaveLength(10);
    expect(causes(s.h, s.id)).toEqual(Array(10).fill('budget'));
    expect((await detail(s.h, s.id)).usage.decision?.calls).toBe(50);
  });

  it('AC-14-16: resume không cấp lại lượt; lượt provider báo lỗi vẫn tính; session khác có ngân sách riêng', async () => {
    const p = fake({ error: 'auth', status: 401 });
    let n = 0;
    const s = await start(p, async (a, h) => {
      setCalls(h, 2);
      await a(ask(++n));
      return n > 2; // hai lần đầu bước hỏng → resume
    });
    expect(s.h.row(s.id)).toMatchObject({ state: 'failed', resumable: 1 });
    expect((await detail(s.h, s.id)).usage.decision).toEqual({ calls: 1, inputTokens: 0, outputTokens: 0 });
    for (const _ of [1, 2]) {
      await s.h.call('session.resume', { sessionId: s.id });
      await s.h.settle();
    }
    expect(s.h.row(s.id).state).toBe('succeeded');
    expect(p.asks).toBe(2);
    expect(causes(s.h, s.id)).toEqual(['error', 'budget']);
    expect(await detail(s.h, s.id)).toMatchObject({ budget: { decisions: { calls: 2 } }, usage: { decision: { calls: 2, ...USAGE } } });

    const other = await s.create();
    await s.h.settle();
    expect((await detail(s.h, other)).usage.decision?.calls).toBe(1);
  });

  it('INV-09: bước bị huỷ giữa lượt không ghi quyết định nào nhưng lượt và token đã tiêu vẫn tính', async () => {
    const p = fake({ usage: USAGE }, { hang: true });
    const s = await start(p, async (a) => (await a(ask(1)), await a(ask(2))), { settle: false });
    await expect.poll(() => p.asks).toBe(2);
    // Lượt đang chờ đã nằm trong DB: engine tắt lúc này thì lần khởi động sau vẫn đếm nó. Ledger mới = tiến trình mới, không có gì trong bộ nhớ.
    setCalls(s.h, 2);
    expect(decisionLedger({ ...s.h.services }).reserve(s.id)).toBe('exhausted');
    await s.h.call('session.cancel', { sessionId: s.id });
    await s.h.settle();
    expect(s.h.db.prepare('SELECT COUNT(*) AS n FROM decisions').get()).toMatchObject({ n: 0 });
    expect((await detail(s.h, s.id)).usage.decision).toEqual({ calls: 2, ...USAGE });
  });

  it('chưa gọi lần nào → session.get trả mặc định 50 / 10 và usage.decision bằng 0; session không có → not_found', async () => {
    const s = await start(fake(), () => Promise.resolve());
    expect(await detail(s.h, s.id)).toMatchObject({
      budget: { decisions: { calls: 50, memoryCalls: 10 } }, usage: { decision: { calls: 0, inputTokens: 0, outputTokens: 0 } },
    });
    expect(() => decisionLedger(s.h.services).reserve('khong-co')).toThrow(/Không có session/);
  });
});
