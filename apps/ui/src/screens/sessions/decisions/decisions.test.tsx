// @vitest-environment jsdom
// T-03-17: quyết định Jev trên màn session (F03 R11, AC-03-09) trên engine giả.
import { ApiFailure, BUILTIN_DECISION_POINTS, apiError, type DecisionListItem, type DomainEventView, type Id, type StepView } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createDevEngine, createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeEvent, registerFakeEvents } from '../fake/events.ts';
import { fakeDecision, fakeDecisionEvent } from '../fake/dev-session.ts';
import { fakeSession } from '../fake/sessions.ts';
import { fakeStep, registerFakeSteps } from '../fake/steps.ts';
import { fakeId, registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { SessionView } from '../view/SessionView.tsx';
import { decisionRef, fullProbability, shortProbability } from './model.ts';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const S = fakeSession({ n: 1, title: 'Thêm validate email', state: 'running' });
const RUN = fakeId(1, '01R');
const OLD_RUN = fakeId(9, '01Q');
const rec = (n: number, patch: Partial<DecisionListItem> = {}) => fakeDecision(n, { sessionId: S.id, stepRunId: RUN, ...patch });
const triage = (patch: Partial<StepView> = {}) => fakeStep('triage', { run: 1, uses: 'decide', state: 'passed', attempts: 1, decision: { label: 'feature', probability: 0.86 }, ...patch });
/** Điểm built-in của thẻ duyệt: lấy theo vị trí trong danh sách, như dữ liệu engine gửi. */
const SCOPE = BUILTIN_DECISION_POINTS[0];

interface Opts {
  records?: DecisionListItem[];
  steps?: StepView[];
  events?: DomainEventView[];
  lng?: 'vi' | 'ja';
  /** Số bản ghi mỗi trang engine trả (nhỏ hơn `limit` xin) để thử lật trang. */
  page?: number;
}

function setup({ records = [rec(1)], steps = [triage(), fakeStep('code', { run: 2, state: 'running', attempts: 1 })], events, lng = 'vi', page = 500 }: Opts = {}) {
  const engine = createFakeEngine();
  const store = { records, steps: new Map<Id, StepView[]>([[S.id, steps]]) };
  engine.handle('session.get', () => S);
  registerFakeSteps(engine, store.steps);
  registerFakeTranscript(engine, new Map([[S.id, []]]));
  registerFakeEvents(engine, new Map([[S.id, events ?? records.map((d, i) => fakeDecisionEvent(i + 1, d))]]));
  engine.handle('decisions.list', ({ sessionId, point, cursor, limit }) => {
    const n = Math.min(limit, page);
    const rows = store.records.filter((d) => d.sessionId === sessionId && d.point === point && (cursor === undefined || d.id < cursor)).sort((a, b) => (a.id < b.id ? 1 : -1));
    return { items: rows.slice(0, n), nextCursor: rows.length > n ? (rows[n - 1]?.id ?? null) : null };
  });
  const r = renderWithEngine(<SessionView sessionId={S.id} />, { engine, lng });
  const lists = () => engine.calls.filter((c) => c.name === 'decisions.list').map((c) => c.input);
  return { ...r, engine, store, lists, user: userEvent.setup() };
}

const step = async (id: string) => {
  await waitFor(() => expect(document.querySelector(`[data-step="${id}"]`)).toBeTruthy());
  return document.querySelector(`[data-step="${id}"]`) as HTMLButtonElement;
};
const fields = (card: HTMLElement) => Object.fromEntries([...card.querySelectorAll('.dc-rows > div')].map((d) => [d.querySelector('dt')?.textContent, d.querySelector('dd')?.textContent]));
const cards = () => [...document.querySelectorAll<HTMLElement>('.dc-card')];
const panel = (name = 'Quyết định của bước triage') => screen.findByRole('region', { name });

async function openRow(user: ReturnType<typeof userEvent.setup>, i: number, tab = 'Sự kiện') {
  if (!screen.queryByRole('tab', { name: tab, selected: true })) await user.click(await screen.findByRole('tab', { name: tab }));
  await waitFor(() => expect(document.querySelectorAll('table.ev-table > tbody > tr').length).toBeGreaterThan(i));
  const row = document.querySelectorAll<HTMLElement>('table.ev-table > tbody > tr')[i] as HTMLElement;
  await user.click(row.querySelector('summary') as HTMLElement);
  return row;
}

describe('Bước decide trên dải bước (F03 R11, T-03-17)', () => {
  it('AC-03-09: nhãn + xác suất đã ghi hiện trên bước decide; không có xác suất → chỉ nhãn; chưa có quyết định → không có gì', async () => {
    setup({ steps: [triage(), triage({ stepId: 'risk', decision: { label: 'needs-review', probability: null } }), triage({ stepId: 'wait', state: 'running', decision: null })] });
    expect((await step('triage')).textContent).toBe('✓qua: triagedecide→ Kết quả: feature 0.86');
    expect((await step('risk')).textContent).toBe('✓qua: riskdecide→ Kết quả: needs-review');
    expect((await step('wait')).textContent).toBe('▶đang chạy: waitdecide');
  });

  it('AC-03-09: bấm bước → thẻ có kết quả, xác suất, ngưỡng, nguồn, model, độ trễ đúng như bản ghi; bấm lại → đóng', async () => {
    const { user, lists } = setup({ records: [rec(1, { probability: 0.8637, threshold: 0.855, latencyMs: 412 })] });
    const b = await step('triage');
    expect(lists()).toEqual([]);
    expect(b.getAttribute('aria-expanded')).toBe('false');
    expect(b.getAttribute('aria-controls')).toBeNull();
    expect(b.title).toBe('Xem quyết định và lọc theo bước triage');
    await user.click(b);
    const region = await panel();
    const card = await within(region).findByRole('region', { name: 'triage decide' });
    expect(fields(card)).toEqual({ 'Kết quả': 'feature', 'Xác suất': '0.8637', 'Ngưỡng': '0.855', 'Nguồn': 'Jev', Model: 'jev-1.14.0', 'Độ trễ': '412 ms' });
    expect(card.querySelector<HTMLElement>('.dc-bar > span')?.style.inlineSize).toBe('86.37%');
    expect(card.querySelector('.dc-bar')?.getAttribute('aria-hidden')).toBe('true');
    expect(lists()).toEqual([{ sessionId: S.id, point: 'step:triage', limit: 50 }]);
    expect(b.getAttribute('aria-expanded')).toBe('true');
    expect(b.getAttribute('aria-controls')).toBe(region.id);
    expect(b.title).toBe('Đóng quyết định và bỏ lọc bước triage');
    await user.click(b);
    expect(cards()).toHaveLength(0);
  });

  it('dùng được bằng bàn phím: Enter trên bước mở thẻ, Tab vào được vùng thẻ', async () => {
    const { user } = setup();
    (await step('triage')).focus();
    await user.keyboard('{Enter}');
    const region = await panel();
    await user.tab(); // bước kế
    await user.tab();
    expect(document.activeElement).toBe(region);
  });

  it('bước không phải decide: không có thẻ, không đọc decisions, tooltip và ARIA như cũ', async () => {
    const { user, lists } = setup();
    const b = await step('code');
    await user.click(b);
    await screen.findByText('Đang lọc theo bước code.');
    expect(b.title).toBe('Bỏ lọc bước code');
    expect(b.getAttribute('aria-expanded')).toBeNull();
    expect(document.querySelector('.dc-step')).toBeNull();
    expect(lists()).toEqual([]);
  });

  it('chỉ bản ghi của step run đang chọn; hỏi người → cả câu trả lời của người lẫn lần Jev không chắc, mới nhất trước', async () => {
    const { user } = setup({
      records: [
        rec(1, { stepRunId: OLD_RUN, label: 'docs' }),
        rec(2, { label: null, probability: null, cause: 'uncertain', truncated: true }),
        rec(3, { label: 'bugfix', probability: null, threshold: null, source: 'human', model: null, latencyMs: null }),
      ],
    });
    await user.click(await step('triage'));
    await waitFor(() => expect(cards()).toHaveLength(2));
    const [human, jev] = cards() as [HTMLElement, HTMLElement];
    expect(fields(human)).toEqual({ 'Kết quả': 'bugfix', 'Xác suất': '—', 'Ngưỡng': '—', 'Nguồn': 'Người chọn', Model: '—', 'Độ trễ': '—' });
    expect(human.querySelector('.dc-bar')).toBeNull();
    expect(human.querySelector('.dc-note')).toBeNull();
    expect(fields(jev)).toMatchObject({ 'Kết quả': 'Chưa có kết quả', 'Xác suất': '—', 'Nguồn': 'Jev', 'Lý do': 'không chắc' });
    expect(jev.querySelector('.dc-note')?.textContent).toBe('State dài hơn giới hạn nên đã bị cắt trước khi gửi.');
  });

  it.each([
    ['memo', 'Nhớ từ lần trước'],
    ['default', 'Mặc định'],
  ] as const)('AC-03-09: nguồn %s', async (source, text) => {
    const { user } = setup({ records: [rec(1, { source })] });
    await user.click(await step('triage'));
    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(fields(cards()[0] as HTMLElement)['Nguồn']).toBe(text);
  });

  it('AC-03-09: xác suất 0 (nhãn mặc định mà Jev cho 0) vẫn là số của bản ghi, không phải "—"', async () => {
    const { user } = setup({ records: [rec(1, { source: 'default', cause: 'uncertain', probability: 0 })] });
    await user.click(await step('triage'));
    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(fields(cards()[0] as HTMLElement)['Xác suất']).toBe('0');
  });

  it('lỗi gọi Jev: câu giải thích, mã, HTTP, request id, thông điệp', async () => {
    const { user } = setup({
      records: [
        rec(1, { cause: 'error', error: { code: 'rate_limited', status: 429, requestId: 'req_1', message: 'Too many\u202e requests' } }),
        rec(2, { cause: 'timeout', error: { code: 'timeout', status: null, requestId: null, message: '' } }),
      ],
    });
    await user.click(await step('triage'));
    await waitFor(() => expect(cards()).toHaveLength(2));
    const [b, a] = cards().map((c) => fields(c)['Lỗi']);
    expect(a).toBe('Jev đang giới hạn tốc độ. Thử lại sau. rate_limited · HTTP 429 Request id: req_1.Too many⟨U+202E⟩ requests');
    expect(b).toBe('Jev không trả lời trong thời gian chờ. timeout');
  });

  it('chữ từ engine là dữ liệu: ký tự vô hình hiện ra, không thành HTML', async () => {
    const { user } = setup({ records: [rec(1, { label: '<b>x</b>\u202ey', model: 'jev\u200b-1' })] });
    await user.click(await step('triage'));
    await waitFor(() => expect(cards()).toHaveLength(1));
    const card = cards()[0] as HTMLElement;
    expect(fields(card)).toMatchObject({ 'Kết quả': '<b>x</b>⟨U+202E⟩y', Model: 'jev⟨U+200B⟩-1' });
    expect(card.querySelector('b')).toBeNull();
    expect(card.querySelector('bdi.dc-label')).toBeTruthy();
  });

  it('chưa có bản ghi → câu báo; quyết định mới tới (kể cả lên người) → đọc lại; event khác thì không', async () => {
    const { user, engine, store, lists } = setup({ records: [], steps: [triage({ state: 'running', decision: null })] });
    await user.click(await step('triage'));
    await screen.findByText('Bước này chưa có quyết định nào được ghi.');
    const push = (id: number, d: DomainEventView) => act(() => engine.emit(`session:${S.id}`, [{ type: 'event', event: { ...d, id } }]));
    push(90, fakeEvent(S.id, 90, 'agent_turn', 'agent:coder', {}));
    await new Promise((r) => setTimeout(r, 20));
    expect(lists()).toHaveLength(1);
    const up = rec(1, { label: null, probability: null, cause: 'uncertain' });
    store.records = [up];
    push(91, fakeDecisionEvent(91, up));
    await waitFor(() => expect(cards()).toHaveLength(1));
    store.records = [up, rec(2, { label: 'docs', source: 'human' })];
    push(92, fakeDecisionEvent(92, store.records[1] as DecisionListItem));
    await waitFor(() => expect(cards()).toHaveLength(2));
    // Đóng rồi mở lại: event lúc đóng không đến thẻ → đọc lại.
    await user.click(await step('triage'));
    store.records = [...store.records, rec(3)];
    await user.click(await step('triage'));
    await waitFor(() => expect(cards()).toHaveLength(3));
  });

  it('đọc lỗi → mã lỗi + Thử lại', async () => {
    const { user, engine } = setup();
    engine.handle('decisions.list', () => {
      throw new ApiFailure(apiError('internal', 'hỏng'));
    });
    await user.click(await step('triage'));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Không đọc được quyết định (internal).');
    engine.handle('decisions.list', () => ({ items: [rec(1)], nextCursor: null }));
    await user.click(within(alert).getByRole('button', { name: 'Thử lại' }));
    await waitFor(() => expect(cards()).toHaveLength(1));
  });
});

describe('Quyết định trong tab Sự kiện (F03 R11, T-03-17)', () => {
  it('AC-03-09: hàng của điểm built-in bung ra → thẻ cùng dạng, tên điểm theo dữ liệu, trên JSON; chỉ đọc khi bung, đọc một lần', async () => {
    const d = rec(1, { point: SCOPE, label: 'yes', probability: 0.78, threshold: 0.7 });
    const { user, lists } = setup({ records: [d] });
    await user.click(await screen.findByRole('tab', { name: 'Sự kiện' }));
    await waitFor(() => expect(document.querySelectorAll('.ev-row')).toHaveLength(1));
    expect(lists()).toEqual([]);
    const row = await openRow(user, 0);
    const card = await within(row).findByRole('region', { name: `Thay đổi vượt phạm vi task ${SCOPE}` });
    expect(card.dataset['decision']).toBe(d.id);
    expect(fields(card)).toMatchObject({ 'Kết quả': 'yes', 'Xác suất': '0.78', 'Ngưỡng': '0.7', 'Nguồn': 'Jev' });
    expect(row.querySelector('pre')?.compareDocumentPosition(card)).toBe(Node.DOCUMENT_POSITION_PRECEDING);
    expect(lists()).toEqual([{ sessionId: S.id, point: SCOPE, limit: 500 }]);
    await user.click(row.querySelector('summary') as HTMLElement);
    await waitFor(() => expect(cards()).toHaveLength(0));
    await openRow(user, 0);
    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(lists()).toHaveLength(1);
  });

  it('INV-11: bản ghi nằm ở trang sau → lật bằng nextCursor tới khi gặp rồi dừng; bản ghi khác cùng điểm không bị lấy nhầm', async () => {
    const records = [1, 2, 3, 4, 5].map((n) => rec(n, { probability: n / 10, label: `l${n}` }));
    const { user, lists } = setup({ records, page: 2 });
    const row = await openRow(user, 1);
    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(fields(row)).toMatchObject({ 'Kết quả': 'l2', 'Xác suất': '0.2' });
    expect(lists().map((x) => (x as { cursor?: string }).cursor)).toEqual([undefined, records[3]?.id]);
  });

  it('decision_escalated cũng có thẻ; bản ghi không còn → câu báo (đã đọc hết trang)', async () => {
    const up = rec(1, { label: null, probability: null, cause: 'budget' });
    const { user } = setup({ records: [up], events: [fakeDecisionEvent(1, up), fakeDecisionEvent(2, rec(7))] });
    const row = await openRow(user, 0);
    await waitFor(() => expect(fields(row)['Lý do']).toBe('hết lượt'));
    expect(await within(await openRow(user, 1)).findByText('Không còn bản ghi quyết định này.')).toBeTruthy();
  });

  it('decisionRef: chỉ event quyết định có session, id và điểm hợp lệ', () => {
    const payload = { decisionId: 'd1', point: 'step:triage' };
    const ok = { type: 'decision_made', sessionId: S.id, payload } as const;
    expect(decisionRef(ok)).toEqual({ sessionId: S.id, decisionId: 'd1', point: 'step:triage' });
    expect(decisionRef({ ...ok, type: 'decision_escalated' })).not.toBeNull();
    expect(decisionRef({ ...ok, type: 'approval_decided' })).toBeNull();
    expect(decisionRef({ ...ok, sessionId: null })).toBeNull();
    for (const bad of [null, 'x', { ...payload, decisionId: '' }, { ...payload, decisionId: 1 }, { ...payload, point: 'la.la' }]) expect(decisionRef({ ...ok, payload: bad })).toBeNull();
  });

  it('AC-03-09: định dạng số — dải bước 2 chữ số làm tròn như engine, thẻ giữ đủ chữ số', () => {
    expect([0.86, 0.845, 0.795, 1, 0].map(shortProbability)).toEqual(['0.86', '0.85', '0.80', '1.00', '0.00']);
    expect([0.86, 0.845, 0.93751, 1 - 0.9, 1].map(fullProbability)).toEqual(['0.86', '0.845', '0.93751', '0.1', '1']);
  });
});

it('JA: nhãn và câu báo', async () => {
  const { user } = setup({ lng: 'ja', records: [rec(1, { label: null, probability: null, cause: 'uncertain' })] });
  const b = await step('triage');
  expect(b.title).toBe('ステップ triage の判断を表示して絞り込む');
  await user.click(b);
  const card = await within(await panel('ステップ triage の判断')).findByRole('region', { name: 'triage decide' });
  expect(fields(card)).toEqual({ 結果: '結果なし', 確率: '—', しきい値: '0.85', 判断元: 'Jev', 理由: '判断できない', モデル: 'jev-1.14.0', 応答時間: '412 ms' });
});

it('bản dev: session mẫu có bước decide và mở được mọi quyết định trong tab Sự kiện', async () => {
  const engine = createDevEngine();
  const tree = await engine.call('session.tree', { filter: 'all' });
  const id = tree.projects[0]?.roots[0]?.id as Id;
  renderWithEngine(<SessionView sessionId={id} />, { engine });
  const user = userEvent.setup();
  await user.click(await step('risk'));
  await waitFor(() => expect(cards()).toHaveLength(2));
  await user.click(await step('risk'));
  const total = (await engine.call('session.events', { sessionId: id })).items.length;
  for (let i = 1; i < total; i++) await openRow(user, i);
  await waitFor(() => expect(cards()).toHaveLength(total - 1));
});
