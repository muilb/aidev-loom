// @vitest-environment jsdom
// T-07-14, T-07-26: review kẹt (F07 R6, AC-07-05) thì màn session liệt kê đúng các finding lặp lại, bỏ qua được ngay ở đó, và nêu cách đi tiếp.
import { MAX_PAGE_LIMIT, type FindingView, type ReviewFindingView, type ReviewRunView, type SessionDetail, type StepView } from '@aidev/contracts';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, expect, it } from 'vitest';
import { fakeFinding, registerFakeFindings } from '../../../components/approval/fake.ts';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeSession } from '../fake/sessions.ts';
import { fakeStep, registerFakeSteps } from '../fake/steps.ts';
import { fakeId, registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { SessionView } from '../view/SessionView.tsx';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const STEPS = [fakeStep('code', { run: 1, state: 'passed', attempts: 2 }), fakeStep('soat', { run: 2, uses: 'review', state: 'failed', attempts: 2 })];
const finding = (n: number, message: string, over: Partial<ReviewFindingView> = {}): ReviewFindingView =>
  ({ id: fakeId(n, '01F'), severity: 'major', file: 'src/a.ts', line: n, message, state: 'open', ...over });
const reviewer = (n: number, findings: ReviewFindingView[]) => ({ reporter: `soat#${n}`, provider: 'claude', model: 'sonnet', verdict: 'fail' as const, findings });

function run(findings: ReviewFindingView[][], reason = 'stuck'): ReviewRunView {
  return {
    stepRunId: fakeId(2, '01R'), stepId: 'soat', attempt: 2, iteration: 2, state: 'failed', reason, startedAt: null, endedAt: null,
    output: { checkedSha: 'a'.repeat(40), verdict: 'fail', reviewers: findings.map((f, i) => reviewer(i + 1, f)), context: [] },
  };
}

async function show(r: ReviewRunView, over: Partial<SessionDetail> = {}, steps: StepView[] = STEPS, findings: FindingView[] = [], lng: 'vi' | 'ja' = 'vi') {
  const s: SessionDetail = { ...fakeSession({ n: 1, state: 'failed' }), stateReason: 'step_failed', resumable: true, currentStepId: 'soat', ...over };
  const engine = createFakeEngine();
  engine.handle('session.get', () => s);
  engine.handle('session.reviews', () => ({ items: [r], nextCursor: null }));
  engine.handle('session.checks', () => ({ items: [], nextCursor: null }));
  registerFakeFindings(engine, findings);
  registerFakeSteps(engine, new Map([[s.id, steps]]));
  registerFakeTranscript(engine, new Map([[s.id, []]]));
  renderWithEngine(<SessionView sessionId={s.id} />, { engine, lng });
  await screen.findByRole('navigation', { name: lng === 'vi' ? 'Dải bước' : 'ステップバー' });
  return { engine, asked: () => engine.calls.filter((c) => c.name === 'session.reviews' && 'stepRunId' in (c.input as object)).map((c) => c.input), session: s };
}
const NAME = 'Bước "soat" bị kẹt: hai lần review liên tiếp báo cùng các vấn đề';
const MANUAL = 'Tự sửa: chưa làm được trong session này, vì có commit làm ngoài app thì session không chạy tiếp được. Hãy viết cách sửa cho agent như trên, hoặc chạy lại từ đầu bằng một session mới.';
const DISMISS = 'Không đồng ý: bỏ qua từng vấn đề ở trên, rồi chạy tiếp từ bước soat.';
const CONTINUE = 'Để đi tiếp, bấm "Chạy tiếp…" rồi chọn bước soat.';
const items = (el: HTMLElement) => within(el).getAllByRole('listitem').map((x) => x.textContent);

/** Finding đã lưu (`session.findings`) và lời reviewer ở lần chạy (`session.reviews`) của cùng một finding. */
const stored = (n: number, over: Partial<FindingView> = {}) => fakeFinding(n, over);
const said = (f: FindingView) => finding(1, f.message, { id: f.id, state: f.state });

it('AC-07-05 (UI): liệt kê đúng finding lặp, mỗi finding một dòng dù hai reviewer cùng báo; ba cách đi tiếp', async () => {
  const a = stored(1, { message: 'Thiếu kiểm null' });
  const b = stored(2, { message: 'Thiếu\u202e test', file: null, line: null });
  const { asked, session } = await show(run([[said(a)], [said(a), said(b)]]), {}, STEPS, [a, b, stored(3, { source: 'check:unit' })]);
  const p = await screen.findByRole('region', { name: NAME });
  await within(p).findByRole('button', { name: 'Bỏ qua: Thiếu kiểm null' });
  within(p).getByRole('button', { name: 'Bỏ qua: Thiếu⟨U+202E⟩ test' });
  // Một dòng tiêu đề và hai finding; finding của bước khác không có mặt.
  expect(within(p).getAllByRole('row')).toHaveLength(3);
  expect(items(p)).toEqual([
    'Cho agent sửa tiếp: chọn bước agent phía trước và viết cách sửa vào ô "Ghi chú".',
    MANUAL,
    DISMISS,
  ]);
  expect(asked()[0]).toMatchObject({ sessionId: session.id, stepRunId: fakeId(2, '01R') });
});

it.each([
  ['vi', 'no_changes', 'Không có thay đổi nào để review.'], ['ja', 'no_changes', 'レビューする変更がありません。'],
  ['vi', 'dirty_tree', 'Có thay đổi chưa commit nên chưa review được.'], ['ja', 'dirty_tree', 'コミットされていない変更があるため、レビューできません。'],
] as const)('AC-07-21, AC-07-24 (%s, %s): không có gì để review → màn session và tab Kiểm tra nói rõ, không có chữ "đạt", không có mã lý do', async (lng, reason, text) => {
  const none: ReviewRunView = { ...run([], reason), output: null };
  await show(none, {}, STEPS, [], lng);
  await screen.findByText(text);
  fireEvent.click(await screen.findByRole('tab', { name: lng === 'vi' ? 'Kiểm tra' : 'チェック' }));
  await waitFor(() => expect(screen.getAllByText(text)).toHaveLength(2));
  const shown = document.body.textContent ?? '';
  expect(shown).not.toContain(reason);
  expect(within(screen.getByRole('tabpanel')).queryByText(/đạt|合格/)).toBeNull();
});

it('T-07-26: bỏ qua ngay trên thẻ, kèm lý do', async () => {
  const a = stored(1, { message: 'Thiếu kiểm null' });
  const { engine } = await show(run([[said(a)]]), {}, STEPS, [a]);
  const p = await screen.findByRole('region', { name: NAME });
  fireEvent.click(await within(p).findByRole('button', { name: 'Bỏ qua: Thiếu kiểm null' }));
  fireEvent.change(within(p).getByRole('textbox'), { target: { value: 'Đã kiểm ở chỗ gọi rồi' } });
  fireEvent.click(within(p).getByRole('button', { name: 'Xác nhận bỏ qua' }));
  await within(p).findByRole('button', { name: 'Mở lại: Thiếu kiểm null' });
  expect(engine.calls.find((c) => c.name === 'finding.dismiss')?.input).toMatchObject({ findingId: a.id, reason: 'Đã kiểm ở chỗ gọi rồi' });
});

it('đã bỏ qua hết → nói rõ, vẫn mở lại được; không chạy tiếp được → không nêu cách đi tiếp', async () => {
  const a = stored(1, { state: 'dismissed', note: 'Đã kiểm ở chỗ gọi rồi' });
  await show(run([[said(a)]]), { resumable: false }, STEPS, [a]);
  const p = await screen.findByRole('region', { name: NAME });
  within(p).getByText('Session đã dừng. Mọi vấn đề lặp lại đều đã được bỏ qua.');
  await within(p).findByRole('button', { name: `Mở lại: ${a.message}` });
  expect(within(p).queryAllByRole('listitem')).toEqual([]);
});

it('T-07-27: đã bỏ qua hết, chạy tiếp được → chỉ nói chạy tiếp', async () => {
  const a = stored(1, { state: 'dismissed', note: 'Đã kiểm ở chỗ gọi rồi' });
  await show(run([[said(a)]]), {}, STEPS, [a]);
  const p = await screen.findByRole('region', { name: NAME });
  within(p).getByText(CONTINUE);
  expect(within(p).queryAllByRole('listitem')).toEqual([]);
});

it('T-07-27: finding của thẻ nằm ngoài trang đầu → vẫn chỉ sang tab Kiểm tra', async () => {
  const many = Array.from({ length: MAX_PAGE_LIMIT + 1 }, (_, i) => stored(i + 1));
  await show(run([[said(many[MAX_PAGE_LIMIT] as FindingView)]]), {}, STEPS, many);
  const p = await screen.findByRole('region', { name: NAME });
  await within(p).findByText('Còn finding khác: xem ở tab Kiểm tra.');
  expect(within(p).queryAllByRole('row')).toEqual([]);
});

it('review trượt vì hết lượt sửa → không nói là kẹt', async () => {
  const { asked } = await show(run([[finding(1, 'x')]], 'step_failed'));
  await waitFor(() => expect(asked()).toHaveLength(1));
  expect(screen.queryByRole('region', { name: NAME })).toBeNull();
});

it.each<[string, Partial<SessionDetail>, StepView[]]>([
  ['dừng ở bước khác', { currentStepId: 'code' }, [fakeStep('code', { run: 3, uses: 'check', state: 'failed', attempts: 3 }), STEPS[1] as StepView]],
  ['đã chạy tiếp', { state: 'running', stateReason: null }, STEPS],
  ['dừng vì hết budget', { stateReason: 'budget_exceeded' }, STEPS],
])('%s → không hỏi lần chạy nào có kẹt không', async (_, over, steps) => {
  const { asked } = await show(run([[finding(1, 'x')]]), over, steps);
  expect(asked()).toEqual([]);
});

const AGENT_STEPS = [STEPS[0] as StepView, fakeStep('soat', { run: 2, uses: 'agent', state: 'failed', attempts: 2 })];
const selfRun = (reason: string, fallback: boolean): ReviewRunView => ({ ...run([], reason), output: null, self: { findings: [finding(1, 'x', { id: fakeFinding(1).id })], fallback, dismissed: false } });
const ACCEPT = 'Nếu bạn chấp nhận kết quả này, hãy bỏ qua lỗi rồi bấm "Chạy tiếp…".';

it('T-06-64: bước agent tự báo chưa đạt → thẻ có nút Bỏ qua; câu trả lời thành một lỗi thì nói cách chấp nhận', async () => {
  const { engine } = await show(selfRun('step_failed', true), {}, AGENT_STEPS, [fakeFinding(1, { source: 'agent:soat' }), fakeFinding(2, { source: 'check:unit' })]);
  const p = await screen.findByRole('region', { name: 'Bước này báo chưa đạt' });
  await within(p).findByRole('button', { name: 'Bỏ qua: Thiếu kiểm tra null 1' });
  // Finding của bước khác không nằm trong thẻ của bước này.
  expect(within(p).queryByText('Thiếu kiểm tra null 2')).toBeNull();
  within(p).getByText(ACCEPT);
  // Đã có câu chấp nhận nên không nêu lại cách bỏ qua.
  expect(items(p)).toHaveLength(2);
  expect(items(p)).not.toContain(DISMISS);
  expect(within(p).queryByText(NAME)).toBeNull();
  expect(engine.calls.some((c) => c.name === 'session.findings')).toBe(true);
});

it('T-06-64: kẹt → nói thêm là kẹt; lỗi đã tách riêng thì không có câu chấp nhận', async () => {
  await show(selfRun('stuck', false), {}, AGENT_STEPS, [fakeFinding(1, { source: 'agent:soat' })]);
  const p = await screen.findByRole('region', { name: 'Bước này báo chưa đạt' });
  within(p).getByText(NAME);
  expect(within(p).queryByText(ACCEPT)).toBeNull();
  expect(items(p)).toContain(DISMISS);
});

it('T-06-64: bước agent dừng vì chuyện khác → không có thẻ', async () => {
  const { asked } = await show({ ...run([], 'step_failed'), output: null }, {}, AGENT_STEPS);
  await waitFor(() => expect(asked()).toHaveLength(1));
  expect(screen.queryByRole('region', { name: 'Bước này báo chưa đạt' })).toBeNull();
});

it.each([
  ['vi', 'timeout', 'Chưa chấm được: hết giờ trước khi có kết quả.'],
  ['vi', 'network', 'Chưa chấm được: mất kết nối tới AI.'],
  ['vi', 'died', 'Chưa chấm được: AI dừng đột ngột.'],
  ['ja', 'timeout', '判定できませんでした：結果が出る前に時間切れになりました。'],
  ['ja', 'network', '判定できませんでした：AI との接続が切れました。'],
  ['ja', 'died', '判定できませんでした：AI が突然停止しました。'],
] as const)('AC-07-31 (%s, %s): bước chưa chấm được → dải bước, khung báo và tab Kiểm tra cùng nói rõ vì sao, không ghi "không đạt"; lần chạy lại ghi rõ', async (lng, cutOff, why) => {
  const [short, again, more, tab] = lng === 'vi'
    ? ['chưa chấm được', 'Chạy lại vì lần trước chưa chấm được.', 'Để đi tiếp, bấm "Chạy tiếp…" rồi chọn bước soat.', 'Kiểm tra']
    : ['判定できず', '前回判定できなかったための再実行です。', '続けるには「続きから実行…」を押して、ステップ「soat」を選びます。', 'チェック'];
  const steps = [STEPS[0] as StepView, { ...(STEPS[1] as StepView), cutOff, rerun: true as const }];
  await show({ ...run([], 'step_failed'), output: null, cutOff, rerun: true }, {}, steps, [], lng);
  await screen.findByText(why);
  screen.getByText(more);
  const step = document.querySelector<HTMLElement>('[data-step="soat"]');
  expect(step?.textContent).toContain(`✕${short}: soat`);
  expect(step?.title.split('\n')).toEqual(expect.arrayContaining([why, again]));
  fireEvent.click(await screen.findByRole('tab', { name: tab }));
  const panel = screen.getByRole('tabpanel');
  await within(panel).findByText(again);
  within(panel).getByText(why);
  expect(document.body.textContent).not.toMatch(/không đạt|trượt|step_failed|timeout|network|died/);
});

it('AC-07-31: session đi tiếp sau bước chưa chấm được → không có khung báo, dải bước vẫn nói rõ', async () => {
  const steps = [STEPS[0] as StepView, { ...(STEPS[1] as StepView), cutOff: 'network' as const }];
  await show({ ...run([], 'step_failed'), output: null, cutOff: 'network' }, { state: 'succeeded', stateReason: null, resumable: false }, steps);
  expect(document.querySelector('[data-step="soat"]')?.textContent).toContain('chưa chấm được');
  expect(document.querySelector('.st-limit')).toBeNull();
});
