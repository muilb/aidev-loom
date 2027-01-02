// @vitest-environment jsdom
// T-07-13: thẻ reviewer ở tab Kiểm tra (F07 §5, AC-07-15 phần giao diện) trên engine giả.
import { type CheckRunView, type ReviewRunView } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeCheckResult, fakeCheckRun, registerFakeChecks } from '../fake/checks.ts';
import { fakeGit, fakeImplementDiff, registerFakeDiff } from '../fake/diff.ts';
import { fakeReviewer, fakeReviewFinding, fakeReviewRun, registerFakeReviews } from '../fake/reviews.ts';
import { fakeSession } from '../fake/sessions.ts';
import { registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { SessionView } from '../view/SessionView.tsx';
import { mergeRuns } from './model.ts';

const scrolled = vi.fn();
beforeAll(() => installFakeLayout());
beforeEach(() => {
  scrolled.mockClear();
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled(this.textContent);
  };
});
afterEach(cleanup);

const S = { ...fakeSession({ n: 1, state: 'running' }), git: fakeGit() };
const EMAIL = 'src/validate/email.ts';

async function setup(reviews: ReviewRunView[] | null, opts: { checks?: CheckRunView[]; lng?: 'vi' | 'ja' } = {}) {
  const engine = createFakeEngine();
  engine.handle('session.get', () => S);
  registerFakeTranscript(engine, new Map([[S.id, []]]));
  registerFakeDiff(engine, new Map([[S.id, fakeImplementDiff()]]));
  registerFakeChecks(engine, new Map([[S.id, opts.checks ?? []]]));
  const store = new Map([[S.id, reviews ?? []]]);
  if (reviews) registerFakeReviews(engine, store);
  renderWithEngine(<SessionView sessionId={S.id} />, { engine, ...(opts.lng ? { lng: opts.lng } : {}) });
  const user = userEvent.setup();
  await screen.findByRole('tab', { name: /^Thay đổi \(|^変更/ });
  await user.click(await screen.findByRole('tab', { name: opts.lng === 'ja' ? 'チェック' : 'Kiểm tra' }));
  return { engine, user, store };
}
const card = (name: RegExp) => screen.findByRole('region', { name });
const rows = (el: HTMLElement) => within(el).getAllByRole('row').slice(1).map((tr) => [...tr.children].map((c) => c.textContent));

describe('Thẻ reviewer (F07 §5, T-07-13)', () => {
  const findings = [
    fakeReviewFinding(2, 'Thiếu kiểm rỗng', { file: EMAIL, severity: 'critical' }), fakeReviewFinding(9, 'File khác\u202e', { file: 'src/khac.ts', line: null, severity: 'minor', state: 'dismissed' }),
    fakeReviewFinding(1, 'chưa có validate email theo yêu cầu', { file: null, line: null }),
  ];

  it('AC-07-15 (UI): mỗi reviewer một thẻ với agent, kết luận, finding; finding không có file đứng đầu với nhãn "Yêu cầu"', async () => {
    await setup([fakeReviewRun(4, [fakeReviewer(1, findings), fakeReviewer(2, [], { provider: 'codex', model: 'gpt-x' })])]);
    const one = await card(/^Reviewer 1: claude \/ claude-sonnet-x không đạt$/);
    expect(rows(one)).toEqual([
      ['lớn', 'Yêu cầu', 'chưa có validate email theo yêu cầu', 'đang mở'],
      ['nghiêm trọng', `${EMAIL}:2`, 'Thiếu kiểm rỗng', 'đang mở'],
      ['nhỏ', 'src/khac.ts', 'File khác⟨U+202E⟩', 'đã bỏ qua'],
    ]);
    const two = await card(/^Reviewer 2: codex \/ gpt-x đạt$/);
    within(two).getByText('Không có finding.');
    expect(within(two).queryByRole('combobox')).toBeNull();
  });

  it('lọc theo mức: chỉ liệt kê mức đang có, nặng trước', async () => {
    const { user } = await setup([fakeReviewRun(4, [fakeReviewer(1, findings)])]);
    const one = await card(/^Reviewer 1/);
    const filter = within(one).getByRole('combobox', { name: 'Mức độ' });
    expect(within(filter).getAllByRole('option').map((o) => o.textContent)).toEqual(['tất cả', 'nghiêm trọng', 'lớn', 'nhỏ']);
    await user.selectOptions(filter, 'nhỏ');
    expect(rows(one).map((r) => r[1])).toEqual(['src/khac.ts']);
  });

  it('bấm vị trí → tab Thay đổi mở đúng file, cuộn tới dòng của bản mới; file ngoài diff chỉ là chữ', async () => {
    const { user } = await setup([fakeReviewRun(4, [fakeReviewer(1, findings)])]);
    const one = await card(/^Reviewer 1/);
    expect(within(one).getAllByRole('button')).toHaveLength(1);
    await user.click(within(one).getByRole('button', { name: `Mở diff tại ${EMAIL}:2` }));
    expect((await screen.findByRole('tab', { name: /^Thay đổi/ })).getAttribute('aria-selected')).toBe('true');
    // Dòng xoá ngay trước có số cũ cũng là 2: phải tới dòng thêm, không phải dòng xoá.
    await waitFor(() => expect(scrolled).toHaveBeenCalledWith('+const EMAIL = /^[^@\\s]+@[^@\\s]+$/;\n'));
    expect(document.querySelectorAll('.cg-hit')).toHaveLength(1);
  });

  it('dòng "Ngữ cảnh" đếm đoạn text, file đưa vào và file chỉ có đường dẫn; bấm mở danh sách', async () => {
    const file = (path: string, inlined: boolean) => ({ kind: 'file' as const, path, chars: 10, inlined });
    const { user } = await setup([fakeReviewRun(4, [fakeReviewer(1, [])], {}, [{ kind: 'text', chars: 91_000, inlined: true }, file('a.md', true), file('b.md', true), file('c.md', false)])]);
    const line = await screen.findByText('Ngữ cảnh: yêu cầu + 1 đoạn text + 3 file (2 đưa vào prompt, 1 chỉ đường dẫn)');
    await user.click(line);
    expect([...(line.closest('details')?.querySelectorAll('li') ?? [])].map((x) => x.textContent)).toEqual(['đoạn text 91.000 ký tự', 'a.md 10 ký tự', 'b.md 10 ký tự', 'c.md chỉ đường dẫn, 10 ký tự']);
  });

  it('chưa có kết quả, dừng trước khi có kết quả → nói rõ; không có ngữ cảnh → chỉ ghi yêu cầu', async () => {
    await setup([
      fakeReviewRun(7, null, { stepId: 'mot' }), fakeReviewRun(6, null, { stepId: 'hai', state: 'failed', reason: 'review_invalid' }),
      fakeReviewRun(5, null, { stepId: 'ba', state: 'failed', reason: 'agent_quota' }), fakeReviewRun(4, [fakeReviewer(1, [])]),
    ]);
    expect((await screen.findAllByText(/Chưa có kết quả|Dừng trước|Ngữ cảnh/)).map((x) => x.textContent)).toEqual([
      'Chưa có kết quả.', 'Dừng trước khi có kết quả: reviewer trả kết quả sai khuôn hai lần.', 'Dừng trước khi có kết quả: agent hết hạn mức.', 'Ngữ cảnh: yêu cầu',
    ]);
  });

  it('trộn với lần chạy check theo thời gian; lần review cũ của cùng bước thu gọn; bỏ qua finding → đọc lại', async () => {
    const { engine, store } = await setup([fakeReviewRun(8, [fakeReviewer(1, findings)], { attempt: 2 }), fakeReviewRun(5, [fakeReviewer(1, findings)])], { checks: [fakeCheckRun('test', 6, [fakeCheckResult('unit')])] });
    await card(/^Reviewer 1/);
    expect(screen.getAllByRole('region', { name: /lần thử/ }).map((r) => r.getAttribute('aria-label'))).toEqual(['review · lần thử 2', 'test · lần thử 1', 'review · lần thử 1']);
    expect(screen.getAllByRole('region', { name: /^Reviewer 1/ })).toHaveLength(1);
    store.set(S.id, [fakeReviewRun(8, [fakeReviewer(1, [])], { attempt: 2 })]);
    act(() => engine.emit(`session:${S.id}`, [{ type: 'event', event: { id: 1, ts: 2_000, sessionId: S.id, type: 'finding_dismissed', actor: 'user', payload: {} } }]));
    await screen.findByText('Không có finding.');
  });

  it('engine chưa có session.reviews → tab như trước, không báo lỗi', async () => {
    await setup(null, { checks: [fakeCheckRun('test', 6, [fakeCheckResult('unit')])] });
    await card(/^test/);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('T-06-64: bước agent tự chấm: chưa đạt thì liệt kê lỗi; đạt nhờ bỏ qua thì nói rõ', async () => {
    const own = (run: number, state: 'failed' | 'passed', dismissed: boolean) => fakeReviewRun(run, null, { stepId: `soat-${run}`, state, self: { findings: [fakeReviewFinding(2, `lỗi ${run}`, { file: EMAIL, state: dismissed ? 'dismissed' : 'open' })], fallback: false, dismissed } });
    await setup([own(5, 'passed', true), own(4, 'failed', false)]);
    const failed = await card(/^soat-4/);
    within(failed).getByText('Bước này báo chưa đạt');
    expect(rows(failed)).toEqual([['lớn', `${EMAIL}:2`, 'lỗi 4', 'đang mở']]);
    const passed = await card(/^soat-5/);
    within(passed).getByText('Đạt vì mọi lỗi đã được bỏ qua');
    expect(within(passed).queryByText('Bước này báo chưa đạt')).toBeNull();
  });

  it('JA: thẻ, nhãn, ngữ cảnh', async () => {
    await setup([fakeReviewRun(4, [fakeReviewer(1, findings)])], { lng: 'ja' });
    const one = await card(/^レビュアー1：claude \/ claude-sonnet-x 不合格$/);
    expect(rows(one)[0]).toEqual(['重要', '要件', 'chưa có validate email theo yêu cầu', '未対応']);
    screen.getByText('コンテキスト：依頼内容');
  });
});

it('mergeRuns: danh sách còn trang chưa tải → giữ lại lần chạy cũ hơn mốc đã tải của nó, để dòng tải thêm không chen vào giữa', () => {
  const checks = [9, 7].map((n) => fakeCheckRun('test', n, []));
  const reviews = [8, 3].map((n) => fakeReviewRun(n, []));
  const ids = (more: boolean) => mergeRuns({ items: checks, more }, { items: reviews, more: false }).map((r) => Number(r.stepRunId.slice(-2)));
  expect(ids(true)).toEqual([9, 8, 7]);
  expect(ids(false)).toEqual([9, 8, 7, 3]);
});
