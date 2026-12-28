// T-14-06 (F14 R3, R8, R18, INV-16): ghi vết + memo của `service-decisions` trên lõi thật (runner, `applyHuman`, DB đúng migration),
// `decisionStore` thật (bảng `decisions`, file dưới `<AIDEV_HOME>` tạm), `service-review` thật và `decision-fake`.
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_DECISIONS_APP_SETTINGS, type DecisionAsk, type DecisionOutcome, type DecisionProvider, type DomainEventView, type Question,
  type SessionDetail, type StepResult, WorkflowSchema,
} from '@aidev/contracts';
import { createDecisionProviderRegistry, decisionLedger, type StepType } from '@aidev/kernel';
import { type ChatHarness, chatHarness, PROJECT_ID } from '@aidev/kernel/testing';
import { createDecisionGateway, type DecisionPorts, humanRecorder } from '@aidev/service-decisions';
import { createReviewPort } from '@aidev/service-review';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeDecisionProvider, createNetworkMock, type FakeDecisionOptions } from '../../providers/decision-fake/src/index.ts';
import { createJevProvider } from '../../providers/decision-jev/src/index.ts';
import { decisionStore, sweepDecisionStates } from '../src/index.ts';

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((f) => f()));

const TOKEN = `ghp_${'a1B2'.repeat(9)}`;
const MODEL = DEFAULT_DECISIONS_APP_SETTINGS.model;
const CHOICE: Question = { type: 'choice', instructions: 'What kind of change?', criteria: { bugfix: 'Fixes behaviour', feature: 'Adds behaviour', docs: null } };
const triage = (over: Partial<DecisionAsk> = {}): DecisionAsk => ({
  point: 'step:triage', state: [{ title: 'Task', text: 'sửa lỗi đăng nhập' }], question: CHOICE,
  rule: { threshold: 0.85, labels: ['bugfix', 'feature', 'docs', 'other'] }, onUncertain: 'human', ...over,
});
const task = (text: string) => [{ title: 'Task', text }];

type Row = Record<string, unknown>;
type Step = (ctx: Parameters<StepType['run']>[0], ask: (a: DecisionAsk) => Promise<DecisionOutcome>) => Promise<StepResult>;
const passed: StepResult = { status: 'passed', output: {} };
const failed: StepResult = { status: 'failed', reason: 'step_failed', findings: [] };

/** Mỗi phần tử của `steps` là một bước `test.<id>` của workflow. `over` thay port sau khi đã nối bản thật. */
async function start(provider: DecisionProvider, steps: Record<string, Step>, over: (h: ChatHarness) => Partial<DecisionPorts> = () => ({})) {
  const outcomes: DecisionOutcome[] = [];
  const types = Object.entries(steps).map(([id, run]): StepType => ({
    id: `test.${id}`, parseConfig: (raw) => raw ?? {}, defaults: { timeoutMin: 1, resumable: true, writes: false },
    run: (ctx) => run(ctx, async (a) => {
      const o = await ctx.decide.ask(a, ctx.signal);
      outcomes.push(o);
      return o;
    }),
  }));
  const h = chatHarness({
    workflows: [WorkflowSchema.parse({
      schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'optional' }, steps: Object.keys(steps).map((id) => ({ id, uses: `test.${id}` })),
    })],
    extraSteps: types,
  });
  cleanups.push(() => h.dispose());
  const providers = createDecisionProviderRegistry();
  providers.register(provider);
  const { profile, maxStateChars } = DEFAULT_DECISIONS_APP_SETTINGS;
  const ports: DecisionPorts = {
    now: h.services.now, providers, ledger: decisionLedger(h.services), teamDenied: () => false,
    settings: () => ({ project: { mode: 'on', shadow: false }, provider: provider.manifest.id, profile, model: MODEL, maxStateChars }),
    ...decisionStore(h.services, h.rt.home), ...over(h),
  };
  h.rt.decide = (at) => createDecisionGateway(ports, at);
  h.rt.review = createReviewPort({ services: h.services, decisions: humanRecorder(ports) });
  const batches: DomainEventView[][] = [];
  h.services.bus.subscribe((evs) => void batches.push([...evs]));
  const { session } = await h.call<{ session: SessionDetail }>('session.create', { workflowId: 'flow', request: 'sửa lỗi', projectId: PROJECT_ID });
  await h.settle();
  const id = session.id;
  return {
    h, id, outcomes, batches,
    rows: () => h.db.prepare('SELECT d.*, r.step_id FROM decisions d JOIN step_runs r ON r.id = d.step_run_id ORDER BY d.id').all<Row>(),
    files: () => filesIn(path.join(h.rt.home, 'sessions', id, 'decisions')),
    async resume(fromStepId?: string) {
      await h.call('session.resume', { sessionId: id, ...(fromStepId ? { fromStepId } : {}) });
      await h.settle();
    },
  };
}
type Started = Awaited<ReturnType<typeof start>>;

const filesIn = (dir: string): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []);
const fake = (o: FakeDecisionOptions = {}) => createFakeDecisionProvider({ model: MODEL, ...o });
const answer = (label: string, p: number) => fake({ byQuestion: { triage: { label, p } } });
const isDecision = (e: DomainEventView) => e.type.startsWith('decision_');
const idOf = (e: DomainEventView) => (e.payload as { decisionId: string }).decisionId;

/** INV-16: mỗi dòng đúng một event, và mỗi event nằm trong transaction có kết quả bước / chuyển state. */
function expectInv16(s: Started): void {
  const events = s.batches.flat().filter(isDecision);
  expect(events.map(idOf).sort()).toEqual(s.rows().map((r) => r['id']));
  for (const r of s.rows()) expect(events.find((e) => idOf(e) === r['id'])?.type).toBe(r['cause'] === null ? 'decision_made' : 'decision_escalated');
  for (const b of s.batches.filter((x) => x.some(isDecision))) expect(b.some((e) => e.type === 'step_finished' || e.type === 'session_state')).toBe(true);
}

describe('bản ghi quyết định — mọi nguồn (T-14-06)', () => {
  it('AC-14-11, INV-16: jev, memo, default, lỗi rồi human — mỗi quyết định một dòng + một event cùng transaction', async () => {
    const p = fake({
      script: [
        { answers: { triage: { label: 'feature', p: 0.9 } } }, { answers: { triage: { label: 'docs', p: 0.5 } } },
        { error: 'auth', status: 401 }, { answers: { triage: { label: 'docs', p: 0.6 } } },
      ],
    });
    const s = await start(p, {
      triage: async (ctx, ask) => {
        await ask(triage());
        await ask(triage());
        await ask(triage({ state: task('khác'), onUncertain: { default: 'bugfix' } }));
        await ask(triage({ state: task('lỗi khoá'), onUncertain: { default: 'bugfix' } }));
        const o = await ask(triage({ state: task('hỏi người'), subject: { type: 'step', id: 'triage' } }));
        if (o.kind !== 'escalate_human') throw new Error('phải hỏi người');
        const options = ['bugfix', 'feature', 'docs', 'other'].map((label) => ({ label, probability: o.hints?.[label] ?? null }));
        return ctx.human.requestInput({ kind: 'decision', question: 'Loại nào?', schema: {}, payload: { decisionId: o.pendingId, point: 'step:triage', options } });
      },
    });
    expect(s.h.row(s.id)).toMatchObject({ state: 'waiting', waitingFor: 'input' });
    expect(p.asks).toBe(4);
    const before = s.rows();
    expect(before.map((r) => [r['source'], r['cause'], r['label'], r['error_code'], r['model']])).toEqual([
      ['jev', null, 'feature', null, MODEL], ['memo', null, 'feature', null, MODEL], ['default', 'uncertain', 'bugfix', null, MODEL],
      ['default', 'error', 'bugfix', 'auth', null], ['jev', 'uncertain', null, null, MODEL],
    ]);
    expectInv16(s);

    // Người trả lời: đúng một dòng `human` nữa, cùng transaction với quyết định approval và `waiting → queued`.
    const approvalId = s.h.db.prepare('SELECT id FROM approvals').get<{ id: string }>()?.id;
    await s.h.call('input.submit', { approvalId, values: { choice: 'other' } });
    await s.h.settle();
    const pending = before[4] as Row;
    const human = s.rows()[5];
    expect(s.rows()).toHaveLength(6);
    expect(s.rows().slice(0, 5)).toEqual(before);
    expect(human).toMatchObject({
      source: 'human', label: 'other', cause: null, step_run_id: pending['step_run_id'], point: 'step:triage', question_key: 'triage',
      question_hash: pending['question_hash'], question_json: pending['question_json'], state_hash: pending['state_hash'], option_seed: pending['option_seed'],
      subject_type: 'step', subject_id: 'triage', answer_json: null, probability: null, threshold: null, model: null, provider: null, state_path: null, input_tokens: null,
    });
    const batch = s.batches.find((b) => b.some((e) => isDecision(e) && idOf(e) === human?.['id']));
    expect(batch?.map((e) => [e.type, e.actor])).toEqual([['approval_decided', 'user'], ['decision_made', 'user'], ['session_state', 'user']]);
    expectInv16(s);
    expect(s.h.row(s.id).state).toBe('succeeded');
  });

  it('INV-16: recordHuman ném (nhãn / id sai) → input.submit rollback, thẻ vẫn chờ, không có dòng human', async () => {
    const s = await start(answer('docs', 0.5), {
      triage: async (ctx, ask) => {
        const o = await ask(triage());
        if (o.kind !== 'escalate_human') throw new Error('phải hỏi người');
        // Thẻ có một phương án câu hỏi không có: `recordHuman` là chốt cuối (INV-15).
        const options = ['docs', 'la'].map((label) => ({ label, probability: null }));
        return ctx.human.requestInput({ kind: 'decision', question: 'Loại nào?', schema: {}, payload: { decisionId: o.pendingId, point: 'step:triage', options } });
      },
    });
    const approvalId = s.h.db.prepare('SELECT id FROM approvals').get<{ id: string }>()?.id;
    await expect(s.h.call('input.submit', { approvalId, values: { choice: 'la' } })).rejects.toThrow();
    expect(s.rows()).toHaveLength(1);
    expect(s.h.db.prepare('SELECT state FROM approvals').get()).toMatchObject({ state: 'pending' });
    expect(s.h.row(s.id).state).toBe('waiting');
    await s.h.call('input.submit', { approvalId, values: { choice: 'docs' } });
    expect(s.rows()).toMatchObject([{ source: 'jev' }, { source: 'human', label: 'docs' }]);
  });

  it.each<[number, string, object]>([
    [403, 'auth', {}], [400, 'too_large', { error_type: 'max_tokens_exceeded' }], [415, 'invalid', {}], [422, 'invalid', {}], [503, 'overloaded', {}], [502, 'transient', {}],
  ])('AC-14-21 (bản ghi): HTTP %d → error_code %s, status, request-id; không có body lỗi trong DB, event, file', async (status, code, body) => {
    const reply = { status, headers: { 'x-request-id': 'req_9' }, body: { detail: { ...body, message: `bad ${TOKEN}` }, input: 'STATE-BI-MAT' } };
    const net = createNetworkMock({ route: () => reply });
    const provider = createJevProvider({ env: { TYPESAFE_API_KEY: 'k-test' }, fetch: net.fetch as never, sleep: () => Promise.resolve() });
    const s = await start(provider, { triage: async (_c, ask) => (await ask(triage({ onUncertain: 'fail' })), passed) });
    expect(s.rows()).toMatchObject([{ source: 'jev', cause: 'error', error_code: code, error_status: status, error_request_id: 'req_9', answer_json: null, model: null }]);
    expect(String(s.rows()[0]?.['error_message']).length).toBeLessThanOrEqual(200);
    const all = JSON.stringify([s.rows(), s.batches, s.outcomes]) + dump(s.h.rt.home);
    expect(all).not.toContain('STATE-BI-MAT');
    expect(all).not.toContain(TOKEN);
    expectInv16(s);
  });
});

/** Nội dung mọi file dưới `dir`. */
const dump = (dir: string): string =>
  fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => fs.readFileSync(path.join(e.parentPath, e.name), 'utf8')).join('\n');

describe('file state đã che (T-14-06)', () => {
  it('INV-12: ghi trước khi gửi, đúng state đã gửi; secret trong state / câu hỏi / lỗi không vào file, DB, event hay request', async () => {
    const p = answer('feature', 0.9);
    const seen: string[][] = [];
    let home = '';
    let dir = '';
    const spy: DecisionProvider = { manifest: p.manifest, status: () => p.status(), ask: (q, sig) => (seen.push(filesIn(dir)), p.ask(q, sig)) };
    const question: Question = { type: 'choice', instructions: `Kind? ${TOKEN}`, criteria: { bugfix: `x ${TOKEN}`, feature: null, docs: null } };
    const s = await start(spy, {
      triage: async (ctx, ask) => {
        dir = path.join(home, 'sessions', ctx.session.id, 'decisions');
        await ask(triage({ question, state: [{ title: `Task ${TOKEN}`, text: `dùng ${TOKEN}` }, { title: 'Diff', text: `+key=${TOKEN}`, untrusted: true }] }));
        return passed;
      },
    }, (h) => ((home = h.rt.home), {}));
    const [row] = s.rows();
    expect(row).toMatchObject({ source: 'jev', label: 'feature', state_path: `sessions/${s.id}/decisions/${String(row?.['id'])}.json` });
    expect(seen).toEqual([[`${String(row?.['id'])}.json`]]);
    const saved = JSON.parse(fs.readFileSync(path.join(s.h.rt.home, String(row?.['state_path'])), 'utf8')) as { state: string };
    expect(saved).toEqual({ model: MODEL, state: p.requests[0]?.state });
    expect(saved.state).toContain('### Task');
    expect(JSON.stringify([s.rows(), s.batches, p.requests]) + dump(s.h.rt.home)).not.toContain(TOKEN);
  });

  it('không gửi state thì không có file: tắt Jev, memo; bản ghi state_path null', async () => {
    const off = await start(answer('feature', 0.9), { triage: async (_c, ask) => (await ask(triage()), passed) }, () => ({
      settings: () => ({ project: { mode: 'off', shadow: false }, provider: 'fake', profile: null, model: MODEL, maxStateChars: 1000 }),
    }));
    expect(off.files()).toEqual([]);
    const memo = await start(answer('feature', 0.9), { triage: async (_c, ask) => (await ask(triage()), await ask(triage()), passed) });
    expect(memo.rows().map((r) => [r['source'], r['state_path'] === null])).toEqual([['jev', false], ['memo', true]]);
    expect(memo.files()).toHaveLength(1);
  });

  it('không ghi được file → không gửi, on_uncertain cause error', async () => {
    const p = answer('feature', 0.9);
    const s = await start(p, { triage: async (_c, ask) => (await ask(triage()), passed) }, (h) => {
      fs.writeFileSync(path.join(h.rt.home, 'sessions'), ''); // `sessions` là file → mkdir lỗi
      return {};
    });
    expect(p.asks).toBe(0);
    expect(s.outcomes).toMatchObject([{ kind: 'escalate_human', cause: 'error' }]);
    expect(JSON.stringify(s.rows())).not.toContain('ENOTDIR');
  });

  it('dọn file mồ côi: bước bị huỷ để lại file không có dòng; giữ file có dòng, file mới; hết ngân sách không để lại file', async () => {
    const p = fake({ script: [{ answers: { triage: { label: 'docs', p: 0.9 } } }, { hang: true }] });
    let left = 1;
    const s = await start(p, { triage: async (_c, ask) => (await ask(triage()), await ask(triage({ state: task('hết lượt') })), passed) }, (h) => ({
      ledger: { ...decisionLedger(h.services), reserve: () => (left-- > 0 ? 'ok' : 'exhausted') },
    }));
    expect(s.rows()).toMatchObject([{ source: 'jev' }, { cause: 'budget', state_path: null }]);
    expect(s.files()).toHaveLength(1);
    const kept = `${String(s.rows()[0]?.['id'])}.json`;

    // Session thứ hai bị huỷ giữa lượt hỏi: không có dòng nào, còn file (INV-16, Owner chấp nhận 2026-12-21).
    left = 1;
    const { session } = await s.h.call<{ session: SessionDetail }>('session.create', { workflowId: 'flow', request: 'x', projectId: PROJECT_ID });
    await expect.poll(() => p.asks).toBe(2);
    await s.h.call('session.cancel', { sessionId: session.id });
    await s.h.settle();
    const other = path.join(s.h.rt.home, 'sessions', session.id, 'decisions');
    expect(s.rows()).toHaveLength(2);
    expect(filesIn(other)).toHaveLength(1);

    const sweep = (before: number) => sweepDecisionStates(s.h.services, s.h.rt.home, before);
    expect(await sweep(0)).toBe(0); // file mới hơn mốc: có thể của bước đang chạy
    expect(filesIn(other)).toHaveLength(1);
    expect(await sweep(Date.now() + 60_000)).toBe(1);
    expect(s.files()).toEqual([kept]);
    expect(filesIn(other)).toEqual([]);
    expect(await sweepDecisionStates(s.h.services, path.join(s.h.rt.home, 'khong-co'), Date.now())).toBe(0);
  });
});

describe('memo đọc bảng `decisions` (T-14-06, R18)', () => {
  /** `triage` hỏi rồi `after` hỏng một lần, để session `failed` + resumable. */
  const flow = (a: () => DecisionAsk = triage): Record<string, Step> => {
    let broken = true;
    return { triage: async (_c, ask) => (await ask(a()), passed), after: () => Promise.resolve(broken ? ((broken = false), failed) : passed) };
  };

  it('AC-14-08: resume từ bước decide đã xong → không gọi lại Jev, source memo, cùng nhãn', async () => {
    const p = answer('feature', 0.9);
    const s = await start(p, flow());
    expect(s.h.row(s.id)).toMatchObject({ state: 'failed', resumable: 1 });
    await s.resume('triage');
    expect(s.h.row(s.id).state).toBe('succeeded');
    expect(p.asks).toBe(1);
    expect(s.outcomes).toMatchObject([{ kind: 'decided', label: 'feature', source: 'jev' }, { kind: 'decided', label: 'feature', source: 'memo' }]);
    const [first, second] = s.rows();
    expect(second).toMatchObject({ source: 'memo', label: 'feature', probability: 0.9, model: MODEL, answer_json: first?.['answer_json'], state_path: null, input_tokens: null, latency_ms: null });
    expect(second?.['step_run_id']).not.toBe(first?.['step_run_id']);
    expectInv16(s);
  });

  it('AC-14-08: câu trả lời không chắc cũng được dùng lại → resume không làm quyết định lật', async () => {
    const p = fake({ script: [{ answers: { triage: { label: 'feature', p: 0.84 } } }, { answers: { triage: { label: 'feature', p: 0.99 } } }] });
    const s = await start(p, flow(() => triage({ onUncertain: { default: 'docs' } })));
    await s.resume('triage');
    expect(p.asks).toBe(1);
    expect(s.rows()).toMatchObject([{ source: 'default', cause: 'uncertain', label: 'docs' }, { source: 'default', cause: 'uncertain', label: 'docs' }]);
  });

  it('R18: hết ngân sách nhưng trúng memo → dùng lại quyết định cũ sau resume, không gọi reserve; câu mới → cause budget', async () => {
    const p = answer('feature', 0.9);
    const reserved: string[] = [];
    let text = 'sửa lỗi đăng nhập';
    const s = await start(p, flow(() => triage({ state: task(text) })), (h) => ({
      ledger: { ...decisionLedger(h.services), reserve: (id) => (reserved.push(id) > 1 ? 'exhausted' : 'ok') },
    }));
    await s.resume('triage');
    expect(reserved).toEqual([s.id]);
    expect(s.outcomes[1]).toMatchObject({ kind: 'decided', label: 'feature', source: 'memo' });
    text = 'câu mới';
    const { session } = await s.h.call<{ session: SessionDetail }>('session.create', { workflowId: 'flow', request: 'x', projectId: PROJECT_ID });
    await s.h.settle();
    expect(reserved).toEqual([s.id, session.id]);
    expect(s.outcomes[2]).toMatchObject({ kind: 'escalate_human', cause: 'budget' });
    expect(p.asks).toBe(1);
    expect(s.h.row(session.id).state).toBe('succeeded');
  });

  it('dòng lỗi không phải câu trả lời → hỏi lại; dòng của người cũng không', async () => {
    const p = fake({ script: [{ error: 'auth', status: 401 }, { answers: { triage: { label: 'docs', p: 0.95 } } }] });
    const s = await start(p, flow(() => triage({ onUncertain: { default: 'bugfix' } })));
    await s.resume('triage');
    expect(p.asks).toBe(2);
    expect(s.rows()).toMatchObject([{ cause: 'error', label: 'bugfix' }, { source: 'jev', label: 'docs' }]);
    const store = decisionStore(s.h.services, s.h.rt.home);
    const r = s.rows()[1] as Record<string, string>;
    const key = { sessionId: s.id, stepRunId: r['step_run_id'] ?? '', questionHash: r['question_hash'] ?? '', stateHash: r['state_hash'] ?? '', model: MODEL };
    expect(store.memo(key)).toEqual({ answer: JSON.parse(r['answer_json'] ?? ''), model: MODEL });
    for (const set of [`source = 'human'`, `source = 'jev', error_code = 'internal'`]) {
      s.h.db.prepare(`UPDATE decisions SET ${set} WHERE id = ?`).run(r['id'] ?? '');
      expect(store.memo(key)).toBeNull();
    }
  });

  it.each<[string, Partial<DecisionAsk>]>([
    ['state', { state: task('yêu cầu đã đổi') }], ['câu hỏi', { question: { ...CHOICE, instructions: 'Other?' } }],
  ])('khoá memo: resume với %s khác → hỏi lại', async (_n, over) => {
    const p = answer('feature', 0.9);
    let n = 0;
    const s = await start(p, flow(() => triage(n++ === 0 ? {} : over)));
    await s.resume('triage');
    expect(p.asks).toBe(2);
    expect(s.rows().map((r) => r['source'])).toEqual(['jev', 'jev']);
  });

  it('khoá memo: khác bước, state, câu hỏi, model hay session → hỏi lại', async () => {
    const p = answer('feature', 0.9);
    let model = MODEL;
    const ask1: Step = async (_c, ask) => (await ask(triage()), passed);
    const s = await start(p, {
      triage: async (_c, ask) => (await ask(triage()), await ask(triage({ state: task('khác') })), await ask(triage({ question: { ...CHOICE, instructions: 'Other?' } })), passed),
      again: ask1, after: flow()['after'] as Step,
    }, () => ({ settings: () => ({ project: { mode: 'on', shadow: false }, provider: 'fake', profile: null, model, maxStateChars: 1000 }) }));
    expect(p.asks).toBe(4); // 3 câu khác nhau ở `triage` + cùng câu ở bước `again`
    expect(s.rows().map((r) => r['source'])).toEqual(Array(4).fill('jev'));
    model = 'jev-9.9.9';
    await s.resume('again');
    expect(p.asks).toBe(5);
    await s.h.call('session.create', { workflowId: 'flow', request: 'x', projectId: PROJECT_ID });
    model = MODEL;
    await s.h.settle();
    expect(p.asks).toBe(9);
    expect(s.rows().every((r) => r['source'] === 'jev')).toBe(true);
  });

  it.each<[DecisionAsk['point'], string[]]>([
    ['step:triage', ['jev', 'memo', 'memo', 'memo']],
    // Điểm ở chế độ shadow (R22) luôn theo nhãn an toàn → `source: default`; vẫn không gọi lại.
    ['review.same_finding', ['default', 'default', 'default', 'default']],
  ])('AC-14-23: %s cặp (A, B) rồi (B, A) → cùng nội dung, một lần gọi, lần hai lấy memo, cả trong bước lẫn sau resume', async (point, sources) => {
    const p = fake({ byQuestion: { same_finding: { p: 0.95 }, triage: { p: 0.95 } } });
    const same = (x: [string, string]): DecisionAsk => ({
      point, state: x.map((i) => ({ title: 'Finding', text: `finding ${i}` })), pair: x, question: { type: 'noul', instructions: 'Same issue?' }, rule: {}, onUncertain: 'safe',
    });
    const s = await start(p, {
      triage: async (_c, ask) => (await ask(same(['a', 'b'])), await ask(same(['b', 'a'])), passed), after: flow()['after'] as Step,
    });
    await s.resume('triage');
    expect(p.asks).toBe(1);
    expect(s.rows().map((r) => r['source'])).toEqual(sources);
    expect(s.rows().map((r) => r['input_tokens'] === null)).toEqual([false, true, true, true]);
    expect(new Set(s.rows().map((r) => `${String(r['question_hash'])} ${String(r['state_hash'])} ${String(r['answer_json'])}`)).size).toBe(1);
  });
});
