// T-02-17 (F02 R10b–R10d, F14 R12; AC-02-16, AC-02-18, AC-02-19, AC-02-21, AC-02-22, phần engine): luật của `workflow.suggest` với provider giả và
// DB thật. Nối vào engine, cài đặt và git thật: `engine-host/test/workflow-suggest.test.ts`.
import { type ApiOutput, type DecisionRecord, DecisionError, type DecisionProvider, WORKFLOW_SUGGEST_LIMITS as LIMITS, WorkflowSuggestOutputSchema } from '@aidev/contracts';
import { writeSessionlessDecision } from '@aidev/kernel';
import { harness, type Harness } from '@aidev/kernel/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerWorkflowSuggestHandler, type SuggestPorts, type SuggestWorkflow } from '../src/index.ts';

const PROJECT = '01JF0000000000000000000P01';
const REQUEST = 'Thêm validate email cho form đăng ký';
const FLOWS: SuggestWorkflow[] = [{ id: 'implement', title: 'Thực hiện', description: 'Sửa code rồi mở PR' }, { id: 'review', title: 'Soát', description: null }];
const NOON = new Date(2027, 0, 1, 12).getTime();
type AskReq = Parameters<DecisionProvider['ask']>[0];
type Out = ApiOutput<'workflow.suggest'>;

let h: Harness | undefined;
beforeEach(() => { vi.useFakeTimers({ now: NOON }); });
afterEach(() => { vi.useRealTimers(); h?.db.close(); h = undefined; });

/** Jev chọn `choice` với xác suất `p`; phần còn lại chia đều. */
const answer = (choice: string, p = 0.91) => (req: AskReq) => {
  const q = req.questions['route'];
  const labels = q?.type === 'choice' ? Object.keys(q.criteria) : [];
  return { model: 'jev-1.14.0', answers: { route: { type: 'choice', choice, confidence: p, probabilities: Object.fromEntries(labels.map((l) => [l, l === choice ? p : (1 - p) / (labels.length - 1)])) } }, usage: { inputTokens: 300, outputTokens: 61 } };
};

interface Setup {
  reply?: (req: AskReq, signal: AbortSignal) => unknown;
  flows?: readonly SuggestWorkflow[] | (() => Promise<readonly SuggestWorkflow[]>);
  ports?: Partial<SuggestPorts>;
}

function setup(o: Setup = {}) {
  const x = (h = harness());
  const { services } = x.router;
  const sent: AskReq[] = [];
  const signals: AbortSignal[] = [];
  const errors: unknown[] = [];
  const state = { denied: false, suggest: true, mode: 'on' as 'on' | 'off', shadow: false, key: true };
  const provider = {
    manifest: { id: 'jev' },
    ask: async (req: AskReq, signal: AbortSignal) => { sent.push(req); signals.push(signal); return await (o.reply ?? answer('implement'))(req, signal); },
  } as unknown as DecisionProvider;
  const stop = registerWorkflowSuggestHandler(x.router, {
    now: () => Date.now(), provider, hasKey: () => state.key, settings: () => ({ profile: 'typesafe', model: 'jev-1.14', maxStateChars: 20_000 }),
    project: (id) => (id === PROJECT ? { decisions: { mode: state.mode, shadow: state.shadow }, suggest: state.suggest } : null),
    workflows: async () => ({ denied: state.denied, items: typeof o.flows === 'function' ? await o.flows() : (o.flows ?? FLOWS) }),
    assertWritable: () => services.events.assertWritable(),
    record: (rec: DecisionRecord) => services.events.transact((emit) => writeSessionlessDecision(services, emit, rec)),
    onError: (e) => void errors.push(e), ...o.ports,
  });
  const ask = async (over: Partial<{ projectId: string; workflowId: string; request: string; dialog: string }> = {}): Promise<Out> =>
    WorkflowSuggestOutputSchema.parse(await x.call<Out>('workflow.suggest', { projectId: PROJECT, workflowId: 'review', request: REQUEST, ...over }));
  const rows = () => x.db.prepare('SELECT * FROM decisions ORDER BY id').all<Record<string, unknown>>();
  const events = () => x.db.prepare("SELECT payload_json AS p, session_id AS s FROM events WHERE type IN ('decision_made', 'decision_escalated')").all<{ p: string; s: string | null }>();
  return { db: x.db, sent, signals, errors, state, stop, ask, rows, events };
}
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

describe('điều kiện hỏi (R10b)', () => {
  type State = ReturnType<typeof setup>['state'];
  it.each<[string, Partial<State>, object, string]>([
    ['project tắt Jev', { mode: 'off' }, {}, 'disabled'],
    ['tắt gợi ý', { suggest: false }, {}, 'disabled'],
    ['nhóm cấm Jev', { denied: true }, {}, 'disabled'],
    ['chế độ chỉ ghi lại', { shadow: true }, {}, 'shadow'],
    ['đang chọn chat', {}, { workflowId: 'chat' }, 'chat'],
    ['yêu cầu 9 ký tự, không tính khoảng trắng', {}, { request: ' abc  def\nghi ' }, 'too_short'],
    ['chưa có khoá', { key: false }, {}, 'no_key'],
  ])('AC-02-16, INV-17: %s → không gửi gì, không ghi gì, nói đúng lý do', async (_n, state, input, skipped) => {
    const s = setup();
    Object.assign(s.state, state);
    expect(await s.ask(input)).toEqual({ suggestion: null, sent: false, skipped });
    expect([s.sent.length, s.rows().length]).toEqual([0, 0]);
  });

  it('ít hơn 2 hay nhiều hơn 50 workflow → không hỏi; `other` không tính', async () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `w${i}`, title: 'W', description: null }));
    const other = { id: 'other', title: 'Khác', description: null };
    expect(await setup({ flows: [FLOWS[0] as SuggestWorkflow, other] }).ask()).toMatchObject({ skipped: 'too_few' });
    expect(await setup({ flows: many(51) }).ask()).toMatchObject({ skipped: 'too_many' });
    expect(await setup({ flows: [...many(50), other], reply: answer('w3') }).ask()).toMatchObject({ sent: true, suggestion: { workflowId: 'w3' } });
  });

  it('INV-17: tắt gợi ý trong lúc đọc git → không gửi; trong lúc chờ Jev → không hiện gợi ý', async () => {
    let go = () => {};
    const s = setup({ flows: () => new Promise((r) => { go = () => r(FLOWS); }) });
    const before = s.ask();
    await tick();
    s.state.suggest = false;
    go();
    expect(await before).toEqual({ suggestion: null, sent: false, skipped: 'disabled' });
    const t = setup({ reply: (r) => { t.state.suggest = false; return answer('implement')(r); } });
    expect(await t.ask()).toEqual({ suggestion: null, sent: true });
    expect(t.rows()).toHaveLength(1);
  });

  it('không có project → not_found; không đọc được workflow → không gửi, không lỗi', async () => {
    await expect(setup().ask({ projectId: '01JF0000000000000000000P02' })).rejects.toMatchObject({ error: { code: 'not_found' } });
    const s = setup({ flows: () => Promise.reject(new Error('git hỏng')) });
    expect(await s.ask()).toEqual({ suggestion: null, sent: false });
    expect(s.errors).toHaveLength(1);
  });
});

describe('gửi gì (R10d)', () => {
  it('AC-02-19, INV-12: che khoá trước rồi mới cắt 4 000 ký tự: khoá nằm vắt qua mốc không lọt nửa đầu', async () => {
    const key = `ghp_${'a1B2'.repeat(9)}`;
    const s = setup();
    await s.ask({ request: `${'chữ '.repeat(996)}xx ${key} ${'đuôi '.repeat(200)}` });
    const text = String(s.sent[0]?.state);
    expect(text).not.toContain('ghp_a1B2');
    expect(text).not.toContain('đuôi đuôi đuôi đuôi');
    expect(text.length).toBeLessThan(LIMITS.request + 50);
    expect(s.rows()[0]).toMatchObject({ truncated: 1 });
  });

  it('AC-02-19: câu hỏi chỉ có id, tên, 300 ký tự đầu của mô tả đã che; không mô tả thì gửi tên; thêm `other` của Jev', async () => {
    const key = `ghp_${'a1B2'.repeat(9)}`;
    const s = setup({ flows: [{ id: 'dai', title: 'Dài', description: `${'m'.repeat(290)} ${key}` }, { id: 'review', title: 'Soát', description: null }, { id: 'other', title: 'Giả', description: 'của project' }] });
    await s.ask();
    const q = s.sent[0]?.questions['route'];
    const criteria = q?.type === 'choice' ? q.criteria : {};
    expect(Object.keys(criteria).sort()).toEqual(['dai', 'other', 'review']);
    expect(criteria['review']).toBe('Soát');
    expect(String(criteria['dai']).length).toBeLessThanOrEqual('Dài: '.length + LIMITS.description);
    expect(JSON.stringify(s.sent)).not.toMatch(/ghp_a|của project|01JF/);
  });
});

describe('kết quả (R10, INV-15)', () => {
  it.each<[string, (r: AskReq) => unknown, Out['suggestion']]>([
    ['chắc đủ', answer('implement', 0.91), { workflowId: 'implement', probability: 0.91 }],
    ['đúng ngưỡng 0.8', answer('implement', 0.8), { workflowId: 'implement', probability: 0.8 }],
    ['dưới ngưỡng', answer('implement', 0.79), null],
    ['Jev chọn `other`', answer('other', 0.95), null],
    ['nhãn lạ', () => ({ model: 'm', answers: { route: { type: 'choice', choice: 'la', confidence: 1, probabilities: { la: 1 } } }, usage: null }), null],
    ['thiếu câu trả lời', () => ({ model: 'm', answers: {}, usage: null }), null],
  ])('%s', async (_n, reply, suggestion) => {
    const s = setup({ reply });
    expect(await s.ask()).toEqual({ suggestion, sent: true });
    expect([s.rows().length, s.events().length]).toEqual([1, 1]);
    expect(s.rows()[0]).toMatchObject({ point: 'workflow.route', session_id: null, step_run_id: null, state_path: null, label: suggestion?.workflowId ?? null });
  });
});

describe('bản ghi và trần (R10c, F14 R12, INV-16)', () => {
  it('AC-02-21: một lần hỏi → một dòng và một event, không có nội dung yêu cầu; cùng yêu cầu thì hash khác nhau', async () => {
    const s = setup();
    await s.ask();
    await s.ask();
    expect(s.rows()).toMatchObject([{ source: 'jev', label: 'implement', input_tokens: 300 }, { source: 'jev' }]);
    expect(s.events().map((e) => e.s)).toEqual([null, null]);
    expect(JSON.stringify([s.rows(), s.events()])).not.toContain('validate');
    expect(s.rows()[0]?.['state_hash']).not.toBe(s.rows()[1]?.['state_hash']);
  });

  it('AC-02-21: lời lỗi của Jev chép lại yêu cầu → bản ghi chỉ có mã', async () => {
    const s = setup({ reply: () => Promise.reject(new DecisionError('invalid', `bad: ${REQUEST}`)) });
    expect(await s.ask()).toEqual({ suggestion: null, sent: true });
    const [row] = s.rows();
    expect(row).toMatchObject({ cause: 'error', label: null });
    expect(JSON.stringify(row)).toContain('invalid');
    expect(JSON.stringify([s.rows(), s.events(), s.errors.map(String)])).not.toContain('validate');
  });

  it('AC-02-22: quá 3 giây → không gợi ý, huỷ request, đúng một bản ghi; câu trả lời tới sau không ghi thêm', async () => {
    let late = () => {};
    const s = setup({ reply: (r) => new Promise((ok) => { late = () => ok(answer('implement')(r)); }) });
    const out = s.ask();
    await tick(LIMITS.waitMs - 1);
    expect(s.rows()).toHaveLength(0);
    await tick(1);
    expect(await out).toEqual({ suggestion: null, sent: true });
    expect(s.signals[0]?.aborted).toBe(true);
    late();
    await tick();
    expect(s.rows()).toMatchObject([{ cause: 'timeout', label: null, latency_ms: LIMITS.waitMs }]);
  });

  it('AC-02-22: lần gọi mới của cùng hộp thoại huỷ lần đang chờ, lần bị huỷ vẫn có bản ghi; hộp thoại khác không bị đụng', async () => {
    const wait: (() => void)[] = [];
    const s = setup({ reply: (r) => new Promise((ok) => { wait.push(() => ok(answer('implement')(r))); }) });
    const [one, other] = [s.ask({ dialog: 'a' }), s.ask({ dialog: 'b' })];
    await tick();
    const two = s.ask({ dialog: 'a', request: `${REQUEST} và số điện thoại` });
    await tick();
    expect(await one).toEqual({ suggestion: null, sent: true });
    expect(s.signals.map((x) => x.aborted)).toEqual([true, false, false]);
    wait.forEach((f) => f());
    expect(await Promise.all([other, two])).toMatchObject([{ suggestion: { workflowId: 'implement' } }, { suggestion: { workflowId: 'implement' } }]);
    expect(s.rows()).toHaveLength(3);
    expect(s.rows().filter((r) => JSON.stringify(r).includes('cancelled'))).toHaveLength(1);
  });

  it('lần bị thay khi chưa gửi → không gửi, không tính; engine tắt khi đang chờ → ghi là bị huỷ', async () => {
    const reads: (() => void)[] = [];
    const s = setup({ flows: () => new Promise((r) => { reads.push(() => r(FLOWS)); }), reply: () => new Promise(() => {}) });
    const [one, two] = [s.ask(), s.ask()];
    await tick();
    reads.forEach((f) => f());
    expect(await one).toEqual({ suggestion: null, sent: false });
    await tick();
    expect(s.sent).toHaveLength(1);
    s.stop();
    expect(await two).toEqual({ suggestion: null, sent: true });
    expect(s.rows()).toHaveLength(1);
  });

  it('AC-02-18: 200 lần trong ngày gồm cả lần đang chờ và bị huỷ → thôi hỏi; sang ngày mới thì hỏi được', async () => {
    const s = setup({ reply: () => new Promise(() => {}) });
    for (let i = 0; i < LIMITS.perDay - 1; i++) { void s.ask({ dialog: `d${i % 2}` }); await tick(); }
    expect(s.sent).toHaveLength(LIMITS.perDay - 1);
    void s.ask({ dialog: 'cuoi' });
    await tick();
    expect(s.sent).toHaveLength(LIMITS.perDay);
    expect(await s.ask({ dialog: 'thua' })).toEqual({ suggestion: null, sent: false, skipped: 'day_limit' });
    await tick(12 * 3_600_000);
    void s.ask({ dialog: 'mai' });
    await tick();
    expect(s.sent).toHaveLength(LIMITS.perDay + 1);
  });

  it('chưa gửi mà biết không ghi được → không gửi; gửi rồi mới hỏng lúc ghi → không hiện gợi ý, vẫn tính vào trần', async () => {
    const no = setup({ ports: { assertWritable: () => { throw new Error('DB khoá'); } } });
    expect(await no.ask()).toEqual({ suggestion: null, sent: false });
    expect([no.sent.length, no.errors.length]).toEqual([0, 1]);
    const s = setup({ ports: { record: () => { throw new Error('đĩa đầy'); } } });
    for (let i = 0; i < LIMITS.perDay; i++) expect(await s.ask()).toEqual({ suggestion: null, sent: true });
    expect(await s.ask()).toMatchObject({ skipped: 'day_limit' });
  });
});
