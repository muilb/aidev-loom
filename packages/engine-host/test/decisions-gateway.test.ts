// T-14-05 (F14, 02 §5b): điều phối của `service-decisions` trên lõi thật (runner + `DecisionLedger` + DB đúng migration) với
// `decision-fake`, và với `decision-jev` qua mock mạng cho phần "có gửi request hay không". Đặt ở engine-host vì package dịch
// vụ không import provider (`services-no-upper`); import theo đường dẫn vì engine-host chỉ khai các package này khi nối thật (T-14-11).
import {
  DEFAULT_DECISIONS_APP_SETTINGS, type DecisionAsk, type DecisionOutcome, type DecisionProvider, type OnUncertain, type Question,
  type SessionDetail, type StepResult, WorkflowSchema,
} from '@aidev/contracts';
import { createDecisionProviderRegistry, decisionLedger, type StepType } from '@aidev/kernel';
import { type ChatHarness, chatHarness, PROJECT_ID } from '@aidev/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeDecisionProvider, createNetworkMock, type FakeDecisionOptions, type NetworkReply } from '../../providers/decision-fake/src/index.ts';
import { createJevProvider } from '../../providers/decision-jev/src/index.ts';
import { createDecisionGateway, type DecisionPorts } from '../../services/decisions/src/index.ts';

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((f) => f()));

const CHOICE: Question = { type: 'choice', instructions: 'What kind of change?', criteria: { bugfix: 'Fixes behaviour', feature: 'Adds behaviour', docs: null } };
const NOUL: Question = { type: 'noul', instructions: 'Is it urgent?' };
const SCOPE: Question = { type: 'noul', instructions: 'Does the diff do work outside the task?' };
const LABELS = ['bugfix', 'feature', 'docs', 'other'];
const triage = (over: Partial<DecisionAsk> = {}): DecisionAsk => ({
  point: 'step:triage', state: [{ title: 'Task', text: 'sửa lỗi đăng nhập' }], question: CHOICE, rule: { threshold: 0.85, labels: LABELS }, onUncertain: 'human', ...over,
});
const noul = (threshold = 0.8, over: Partial<DecisionAsk> = {}) => triage({ question: NOUL, rule: { threshold }, ...over });
const scopeDrift = (over: Partial<DecisionAsk> = {}): DecisionAsk => ({
  point: 'approval.scope_drift', state: [{ title: 'Diff', text: '+x', untrusted: true }], question: SCOPE, rule: {}, onUncertain: 'safe', ...over,
});

interface Ran {
  h: ChatHarness;
  id: string;
  outcomes: DecisionOutcome[];
  rows: Record<string, unknown>[];
  events: { type: string; payload: unknown }[];
}

type Over = Partial<DecisionPorts> | ((h: ChatHarness) => Partial<DecisionPorts>);

/** Chạy một session thật: bước `test.ask` hỏi lần lượt từng câu qua `ctx.decide`. */
async function run(provider: DecisionProvider, asks: DecisionAsk[], over: Over = {}): Promise<Ran> {
  const outcomes: DecisionOutcome[] = [];
  const step: StepType = {
    id: 'test.ask', parseConfig: (raw) => raw ?? {}, defaults: { timeoutMin: 1, resumable: true, writes: false },
    run: async (ctx): Promise<StepResult> => {
      for (const a of asks) outcomes.push(await ctx.decide.ask(a, ctx.signal));
      return { status: 'passed', output: {} };
    },
  };
  const h = chatHarness({
    workflows: [WorkflowSchema.parse({ schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'optional' }, steps: [{ id: 'triage', uses: 'test.ask' }] })],
    extraSteps: [step],
  });
  cleanups.push(() => h.dispose());
  const providers = createDecisionProviderRegistry();
  providers.register(provider);
  const extra = typeof over === 'function' ? over(h) : over;
  h.rt.decide = (at) => createDecisionGateway({
    now: h.services.now, providers, ledger: decisionLedger(h.services), teamDenied: () => false,
    settings: () => settings(provider.manifest.id), ...extra,
  }, at);
  const { session } = await h.call<{ session: SessionDetail }>('session.create', { workflowId: 'flow', request: 'sửa lỗi', projectId: PROJECT_ID });
  await h.settle();
  return {
    h, id: session.id, outcomes, rows: h.db.prepare('SELECT * FROM decisions ORDER BY id').all<Record<string, unknown>>(),
    events: h.committed.filter((e) => e.type.startsWith('decision_')).map((e) => ({ type: e.type, payload: e.payload })),
  };
}
const settings = (provider: string, project: { mode: 'on' | 'off'; shadow: boolean } = { mode: 'on', shadow: false }) => {
  const { profile, model, maxStateChars } = DEFAULT_DECISIONS_APP_SETTINGS;
  return { project, provider, profile, model, maxStateChars };
};
const fake = (o: FakeDecisionOptions = {}) => createFakeDecisionProvider({ model: 'jev-1.14.0', ...o });
const answer = (spec: { p: number } | { label: string; p: number }) => fake({ byQuestion: { triage: spec, scope_drift: spec } });

/** Jev thật + mock mạng; `fetch` toàn cục cũng bị thay để bắt request đi đường khác. */
function jev(replies: NetworkReply[], env: Record<string, string> = { TYPESAFE_API_KEY: 'k-test' }) {
  const net = createNetworkMock({ replies });
  cleanups.push(net.install());
  return { net, provider: createJevProvider({ env, fetch: net.fetch as never }) };
}

describe('điều phối quyết định — ngưỡng và nhãn (T-14-05)', () => {
  it('AC-14-01, INV-16: choice 0.86 @0.85 → nhãn đó, source jev, một dòng decisions + một decision_made', async () => {
    const p = answer({ label: 'feature', p: 0.86 });
    const r = await run(p, [triage({ subject: { type: 'step', id: 'triage' } })]);
    expect(r.outcomes).toMatchObject([{ kind: 'decided', label: 'feature', source: 'jev', answer: { type: 'choice', choice: 'feature' } }]);
    expect(r.outcomes[0]).not.toHaveProperty('cause');
    expect(r.rows).toMatchObject([{
      session_id: r.id, point: 'step:triage', question_key: 'triage', provider: 'fake', profile: 'typesafe', model: 'jev-1.14.0', label: 'feature',
      probability: 0.86, confidence: 0.86, threshold: 0.85, source: 'jev', error_code: null, truncated: 0, subject_id: 'triage', input_tokens: 0,
    }]);
    expect((r.outcomes[0] as { decisionId: string }).decisionId).toBe(r.rows[0]?.['id']);
    expect(r.events).toMatchObject([{ type: 'decision_made', payload: { label: 'feature', source: 'jev' } }]);
    // Câu hỏi trong bản ghi đúng là câu đã gửi (đã thêm `other`, đã xáo theo seed), model là model ghim.
    expect(p.requests).toHaveLength(1);
    expect(p.requests[0]?.model).toBe('jev-1.14.0');
    expect(JSON.stringify(p.requests[0]?.questions['triage'])).toBe(r.rows[0]?.['question_json']);
    expect(Object.keys((p.requests[0]?.questions['triage'] as { criteria: object }).criteria).sort()).toEqual([...LABELS].sort());
    expect(r.rows[0]?.['option_seed']).toEqual(expect.any(Number));
  });

  it.each<[string, OnUncertain, object]>([
    ['human', 'human', { kind: 'escalate_human', cause: 'uncertain', hints: { feature: 0.84 } }],
    ['default', { default: 'docs' }, { kind: 'decided', label: 'docs', source: 'default', cause: 'uncertain', answer: { choice: 'feature' } }],
    ['fail', 'fail', { kind: 'failed', reason: 'decision_uncertain', cause: 'uncertain' }],
  ])('AC-14-01: choice 0.84 @0.85 → on_uncertain %s, một decision_escalated', async (_n, onUncertain, expected) => {
    const r = await run(answer({ label: 'feature', p: 0.84 }), [triage({ onUncertain })]);
    expect(r.outcomes).toMatchObject([expected]);
    const isDefault = typeof onUncertain === 'object';
    expect(r.rows).toMatchObject([{ label: isDefault ? 'docs' : null, source: isDefault ? 'default' : 'jev' }]);
    expect(r.rows[0]?.['answer_json']).toContain('"choice":"feature"');
    if (!isDefault) expect(r.rows[0]?.['probability']).toBeNull();
    else expect(r.rows[0]?.['probability']).toBeCloseTo(0.16 / 3, 6); // xác suất của nhãn được dùng, không phải nhãn Jev chọn
    expect(r.events).toEqual([{ type: 'decision_escalated', payload: { decisionId: r.rows[0]?.['id'], point: 'step:triage', cause: 'uncertain' } }]);
    if (r.outcomes[0]?.kind === 'escalate_human') expect(r.outcomes[0].pendingId).toBe(r.rows[0]?.['id']);
  });

  it('AC-14-02: Jev chọn other 0.95 → không chắc; other: false → không thêm phương án other', async () => {
    expect((await run(answer({ label: 'other', p: 0.95 }), [triage()])).outcomes).toMatchObject([{ kind: 'escalate_human', cause: 'uncertain' }]);
    const p = answer({ label: 'docs', p: 0.95 });
    await run(p, [triage({ rule: { threshold: 0.85, labels: ['bugfix', 'feature', 'docs'] } })]);
    expect(Object.keys((p.requests[0]?.questions['triage'] as { criteria: object }).criteria).sort()).toEqual(['bugfix', 'docs', 'feature']);
  });

  it.each<[string, number, number, object]>([
    ['AC-14-03: noul 0.5 @0.8 → không chắc', 0.5, 0.8, { kind: 'escalate_human', cause: 'uncertain', hints: { yes: 0.5, no: 0.5 } }],
    ['AC-14-03: noul 0.15 @0.8 → no', 0.15, 0.8, { kind: 'decided', label: 'no', source: 'jev' }],
    ['AC-14-24: noul 0.2000000001 @0.8 → no', 0.2000000001, 0.8, { kind: 'decided', label: 'no' }],
    ['AC-14-24: noul 0.795 @0.8 → yes', 0.795, 0.8, { kind: 'decided', label: 'yes' }],
  ])('%s', async (_n, p, threshold, expected) => {
    const r = await run(answer({ p }), [noul(threshold)]);
    expect(r.outcomes).toMatchObject([expected]);
    const label = (expected as { label?: string }).label;
    if (label) expect(r.rows[0]?.['probability']).toBe(label === 'yes' ? p : 1 - p); // lưu giá trị gốc, không làm tròn
  });

  it('AC-14-24: choice 0.845 @0.85 → chấp nhận', async () => {
    expect((await run(answer({ label: 'bugfix', p: 0.845 }), [triage()])).outcomes).toMatchObject([{ kind: 'decided', label: 'bugfix', source: 'jev' }]);
  });
});

describe('điều phối quyết định — lỗi provider (T-14-05)', () => {
  it('AC-14-04 (engine): không có TYPESAFE_API_KEY → mọi câu đi on_uncertain, 0 request, session vẫn succeeded', async () => {
    const { net, provider } = jev([], {});
    const r = await run(provider, [triage(), triage({ onUncertain: { default: 'docs' } }), triage({ onUncertain: 'fail' }), scopeDrift()]);
    expect(r.outcomes).toMatchObject([
      { kind: 'escalate_human', cause: 'error' }, { kind: 'decided', label: 'docs', source: 'default', cause: 'error' },
      { kind: 'failed', cause: 'error' }, { kind: 'failed', cause: 'error' },
    ]);
    expect(net.calls()).toBe(0);
    expect(r.h.row(r.id).state).toBe('succeeded');
    expect(r.rows.map((x) => x['error_code'])).toEqual(['auth', 'auth', 'auth', 'auth']);
    expect(r.events.map((e) => e.type)).toEqual(Array(4).fill('decision_escalated'));
  });

  it('AC-14-05 (Decider): 429 hai lần rồi 200 → quyết định thành công, Decider gọi provider đúng một lần', async () => {
    const e = { error: 'rate_limited' as const, status: 429 };
    const p = fake({ script: [e, e, { answers: { triage: { label: 'docs', p: 0.9 } } }] });
    const r = await run(p, [triage()]);
    expect(r.outcomes).toMatchObject([{ kind: 'decided', label: 'docs', source: 'jev' }]);
    expect([p.asks, p.calls]).toEqual([1, 3]);
    expect(r.rows).toHaveLength(1);
  });

  it('AC-14-05 (Decider): provider bỏ cuộc sau khi tự thử lại → không gọi lại, đi on_uncertain', async () => {
    const e = { error: 'overloaded' as const, status: 529 };
    const p = fake({ script: [e, e, e, { answers: { triage: { label: 'docs', p: 0.9 } } }] });
    const r = await run(p, [triage()]);
    expect(r.outcomes).toMatchObject([{ kind: 'escalate_human', cause: 'error' }]);
    expect([p.asks, p.calls]).toEqual([1, 3]);
  });

  it('AC-14-05 (Decider): 401 → auth, một request, đi R7; body lỗi không vào bản ghi, event hay outcome', async () => {
    const { net, provider } = jev([{ status: 401, body: { detail: 'bad key', input: 'STATE-BI-MAT' } }]);
    const r = await run(provider, [triage()]);
    expect(r.outcomes).toMatchObject([{ kind: 'escalate_human', cause: 'error' }]);
    expect(net.calls('api.typesafe.ai')).toBe(1);
    expect(r.rows).toMatchObject([{ error_code: 'auth', source: 'jev', label: null, model: null }]);
    expect(JSON.stringify([r.rows, r.events, r.outcomes])).not.toContain('STATE-BI-MAT');
  });

  it('timeout của provider → cause timeout', async () => {
    const r = await run(fake({ script: [{ hang: true }], timeoutMs: 20 }), [triage()]);
    expect(r.outcomes).toMatchObject([{ kind: 'escalate_human', cause: 'timeout' }]);
    expect(r.rows).toMatchObject([{ error_code: 'timeout' }]);
  });

  it('huỷ session khi đang hỏi → không ghi quyết định nào', async () => {
    const p = fake({ script: [{ hang: true }] });
    let h: ChatHarness | undefined;
    let cancelled: Promise<unknown> | undefined;
    // Huỷ ngay khi provider bắt đầu được hỏi.
    const slow: DecisionProvider = {
      manifest: p.manifest, status: () => p.status(),
      ask: (q, s) => {
        cancelled = h?.call('session.cancel', { sessionId: h.db.prepare('SELECT id FROM sessions').get<{ id: string }>()?.id });
        return p.ask(q, s);
      },
    };
    const r = await run(slow, [triage()], (x) => ((h = x), {}));
    await cancelled;
    expect(p.asks).toBe(1);
    expect(r.h.row(r.id).state).toBe('cancelled');
    expect(r.outcomes).toEqual([]);
    expect(r.rows).toEqual([]);
  });
});

describe('điều phối quyết định — bật / tắt, dữ liệu rời máy (T-14-05)', () => {
  const both = [triage(), triage({ onUncertain: { default: 'feature' } }), scopeDrift()];
  const ok: NetworkReply = { status: 200, body: { model: 'jev-1.14.0', answers: { triage: { type: 'noul', noul: 0.9 } }, usage: { input_tokens: 297, output_tokens: 23 } } };

  it('đối chứng: project bật → có đúng một request tới Jev, state trong request đã che', async () => {
    const { net, provider } = jev([ok]);
    const token = `ghp_${'a1B2'.repeat(9)}`;
    const r = await run(provider, [noul(0.8, { state: [{ title: 'Task', text: `dùng ${token}` }] })]);
    expect(r.outcomes).toMatchObject([{ kind: 'decided', label: 'yes', source: 'jev' }]);
    expect(net.calls('api.typesafe.ai')).toBe(1);
    expect(net.requests[0]?.body).toContain('### Task');
    expect(net.requests[0]?.body).not.toContain(token); // INV-17: state gửi đi đã qua bộ che secret
    expect(r.rows).toMatchObject([{ model: 'jev-1.14.0', input_tokens: 297, output_tokens: 23 }]);
  });

  it.each<[string, Partial<DecisionPorts>]>([
    ['AC-14-06, INV-17: project decisions off', { settings: () => settings('jev', { mode: 'off', shadow: false }) }],
    ['AC-14-06, INV-17: project off kèm shadow', { settings: () => settings('jev', { mode: 'off', shadow: true }) }],
    ['INV-17: ràng buộc nhóm restrict.decisions deny', { settings: () => settings('jev'), teamDenied: () => true }],
    ['INV-17: ràng buộc nhóm thắng cả shadow', { settings: () => settings('jev', { mode: 'on', shadow: true }), teamDenied: () => Promise.resolve(true) }],
  ])('%s → 0 request, kể cả điểm built-in; đi on_uncertain cause disabled', async (_n, over) => {
    const { net, provider } = jev([ok, ok, ok]);
    const r = await run(provider, both, over);
    expect(net.calls()).toBe(0);
    expect(r.outcomes).toMatchObject([
      { kind: 'escalate_human', cause: 'disabled' }, { kind: 'decided', label: 'feature', source: 'default', cause: 'disabled' }, { kind: 'failed', cause: 'disabled' },
    ]);
    expect(r.rows).toHaveLength(3);
    for (const x of r.rows) expect(x).toMatchObject({ source: 'default', provider: null, model: null, answer_json: null, state_path: null });
    expect(r.h.row(r.id).state).toBe('succeeded');
  });

  it('decisions.shadow: vẫn hỏi và ghi câu trả lời, nhưng đi on_uncertain; nơi gọi không thấy xác suất', async () => {
    const p = answer({ label: 'feature', p: 0.99 });
    const r = await run(p, [triage(), triage({ onUncertain: { default: 'docs' } })], { settings: () => settings('fake', { mode: 'on', shadow: true }) });
    expect(p.asks).toBe(2);
    expect(r.outcomes).toEqual([
      { kind: 'escalate_human', cause: 'shadow', pendingId: r.rows[0]?.['id'] },
      { kind: 'decided', label: 'docs', source: 'default', cause: 'shadow', decisionId: r.rows[1]?.['id'] },
    ]);
    for (const x of r.rows) expect(x['answer_json']).toContain('"choice":"feature"');
  });

  it('ngân sách: reserve chỉ gọi một lần ngay trước provider; exhausted → cause budget, không gọi provider, session không fail', async () => {
    const p = answer({ label: 'feature', p: 0.9 });
    let left = 1;
    const reserved: string[] = [];
    const r = await run(p, [triage(), triage()], (h) => ({
      ledger: { ...decisionLedger(h.services), reserve: (id) => (reserved.push(id), left-- > 0 ? 'ok' : 'exhausted') },
    }));
    expect(r.outcomes).toMatchObject([{ kind: 'decided', label: 'feature' }, { kind: 'escalate_human', cause: 'budget' }]);
    expect(reserved).toEqual([r.id, r.id]);
    expect(p.asks).toBe(1);
    expect(r.events.map((e) => (e.payload as { cause?: string }).cause)).toEqual([undefined, 'budget']);
    expect(r.h.row(r.id).state).toBe('succeeded');
  });
});

describe('điều phối quyết định — điểm built-in (T-14-05)', () => {
  it.each<[number, object]>([
    [0.7, { kind: 'decided', label: 'yes', source: 'jev' }],
    [0.3, { kind: 'decided', label: 'no', source: 'jev' }],
    [0.5, { kind: 'failed', cause: 'uncertain' }],
  ])('scope_drift p = %d dùng ngưỡng 0.7 trong code dù nơi gọi khai khác', async (p, expected) => {
    const r = await run(answer({ p }), [scopeDrift({ rule: { threshold: 0.99 } })]);
    expect(r.outcomes).toMatchObject([expected]);
    expect(r.rows).toMatchObject([{ threshold: 0.7, question_key: 'scope_drift' }]);
  });

  it('điểm ở chế độ shadow / chưa có ngưỡng → nhãn an toàn, không phải câu trả lời của Jev, kể cả khi nơi gọi khai default', async () => {
    const p = fake({ byQuestion: { finding_resolved: { p: 0.99 }, worth_keeping: { p: 0.99 }, relevant: { p: 0.99 } } });
    const r = await run(p, [
      scopeDrift({ point: 'review.finding_resolved', onUncertain: { default: 'yes' } }), scopeDrift({ point: 'memory.worth_keeping' }),
      scopeDrift({ point: 'memory.relevant', onUncertain: 'human' }),
    ]);
    expect(p.asks).toBe(3);
    expect(r.outcomes.map((o) => ({ ...o, decisionId: undefined }))).toEqual([
      { kind: 'decided', label: 'no', source: 'default', cause: 'shadow' }, { kind: 'decided', label: 'no', source: 'default', cause: 'shadow' },
      { kind: 'failed', reason: 'decision_uncertain', cause: 'shadow' },
    ]);
  });
});
