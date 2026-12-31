// @vitest-environment jsdom
// T-10-61: màn kết quả của session bắt đầu từ PR (F10 R18, R20; AC-10-48 phần giao diện, AC-10-55) trên engine giả.
import { type ReviewRunView, type SessionDetail } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../../dev/fake-engine.ts';
import { createFakePrs, FAKE_OPEN_PRS, fakePrSource } from '../../dialogs/new-session/from-pr/fake.ts';
import { registerFakeChecks } from '../sessions/fake/checks.ts';
import { fakeGit, fakeImplementDiff, registerFakeDiff } from '../sessions/fake/diff.ts';
import { fakeReviewer, fakeReviewFinding, fakeReviewRun, registerFakeReviews } from '../sessions/fake/reviews.ts';
import { fakeSession } from '../sessions/fake/sessions.ts';
import { registerFakeTranscript } from '../sessions/fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../sessions/test-utils.tsx';
import { SessionView } from '../sessions/view/SessionView.tsx';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const [PR] = FAKE_OPEN_PRS as [(typeof FAKE_OPEN_PRS)[number]];
const HEAD = 'c'.repeat(40);
const base = (): SessionDetail => ({ ...fakeSession({ n: 1, state: 'succeeded', endedAt: Date.now() - 1000, projectId: '01PR0000000000000000000000' }), git: fakeGit(), fromPr: { prUrl: PR.prUrl, number: PR.number, headSha: HEAD } });

function setup(run: ReviewRunView | null, { session = base(), head = () => HEAD, lng }: { session?: SessionDetail; head?: () => string; lng?: 'vi' | 'ja' } = {}) {
  const engine = createFakeEngine();
  engine.handle('session.get', () => session);
  registerFakeTranscript(engine, new Map([[session.id, []]]));
  registerFakeDiff(engine, new Map([[session.id, fakeImplementDiff()]]));
  registerFakeChecks(engine, new Map([[session.id, []]]));
  registerFakeReviews(engine, new Map([[session.id, run ? [run] : []]]));
  const read = vi.fn(createFakePrs({ source: (i) => fakePrSource(i, { headSha: head() }) })['pr.source']);
  engine.handle('pr.source', read);
  renderWithEngine(<SessionView sessionId={session.id} />, { engine, ...(lng ? { lng } : {}) });
  return { engine, read, user: userEvent.setup() };
}
const selected = () => screen.getAllByRole('tab').find((x) => x.getAttribute('aria-selected') === 'true')?.textContent;
const FOUND = [fakeReviewFinding(2, 'Thiếu kiểm rỗng @an', { severity: 'critical' }), fakeReviewFinding(3, 'Tên chưa rõ', { severity: 'major' }), fakeReviewFinding(4, 'Trùng', { severity: 'major' })];

describe('màn kết quả của session bắt đầu từ PR (T-10-61)', () => {
  it('AC-10-55: mở session đã xong → vào thẳng Kiểm tra; thẻ ghi số nhận xét theo mức hoặc "AI không có nhận xét nào", không có "đạt", "không đạt"', async () => {
    setup(fakeReviewRun(4, [fakeReviewer(1, FOUND), fakeReviewer(2, [])]));
    await screen.findByRole('region', { name: 'Reviewer 1: claude / claude-sonnet-x 1 nghiêm trọng · 2 lớn' });
    screen.getByRole('region', { name: 'Reviewer 2: claude / claude-sonnet-x AI không có nhận xét nào' });
    expect(selected()).toBe('Kiểm tra');
    expect(screen.queryByText(/đạt|Không có finding/)).toBeNull();
  });

  const push = (engine: ReturnType<typeof setup>['engine'], session: SessionDetail) => act(() => engine.emit(`session:${session.id}`, [{ type: 'session', session }]));

  it('session đang chạy thì mở ở Hội thoại; xong trong lúc đang xem cũng không nhảy tab', async () => {
    const session: SessionDetail = { ...base(), state: 'running', endedAt: null };
    const { engine } = setup(fakeReviewRun(4, [fakeReviewer(1, [])]), { session });
    await screen.findByRole('tab', { name: 'Kiểm tra' });
    expect(selected()).toBe('Hội thoại');
    push(engine, { ...session, state: 'succeeded', endedAt: Date.now() + 1000, updatedAt: session.updatedAt + 1 });
    await screen.findAllByRole('button', { name: 'Chạy lại' });
    expect(selected()).toBe('Hội thoại');
  });

  it('màn mở lên bằng bản nhớ tạm còn ghi đang chạy, đọc lại thì đã xong từ trước → vẫn vào Kiểm tra; đã tự chọn tab thì giữ', async () => {
    const session: SessionDetail = { ...base(), state: 'running', endedAt: null };
    const done = { ...base(), updatedAt: session.updatedAt + 1 };
    const one = setup(fakeReviewRun(4, [fakeReviewer(1, [])]), { session });
    await screen.findByRole('tab', { name: 'Kiểm tra' });
    push(one.engine, done);
    await waitFor(() => expect(selected()).toBe('Kiểm tra'));
    cleanup();
    const two = setup(fakeReviewRun(4, [fakeReviewer(1, [])]), { session });
    await two.user.click(await screen.findByRole('tab', { name: 'Sự kiện' }));
    push(two.engine, done);
    await screen.findAllByRole('button', { name: 'Chạy lại' });
    expect(selected()).toBe('Sự kiện');
  });

  it('workflow không có bước chấm: session đã xong nhưng tab Kiểm tra trống → giữ tab mặc định', async () => {
    const { engine } = setup(null);
    await screen.findByRole('tab', { name: 'Kiểm tra' });
    await screen.findByText('PR chưa có commit mới.');
    await waitFor(() => expect(engine.calls.some((c) => c.name === 'session.reviews')).toBe(true));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(selected()).toBe('Hội thoại');
  });

  it('session thường đã xong vẫn mở ở Hội thoại, thẻ vẫn ghi đạt, không đọc PR nào', async () => {
    const { fromPr: _, ...session } = base();
    const { user, read } = setup(fakeReviewRun(4, [fakeReviewer(1, [])]), { session });
    await user.click(await screen.findByRole('tab', { name: 'Kiểm tra' }));
    await screen.findByRole('region', { name: 'Reviewer 1: claude / claude-sonnet-x đạt' });
    expect(screen.queryByRole('button', { name: 'Sao chép Markdown' })).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it('AC-10-55: diff bị cắt → nói bao nhiêu trên tổng số file và tên file; Markdown có đủ mức, file, dòng, chữ và câu đó', async () => {
    const run = fakeReviewRun(4, [fakeReviewer(1, FOUND)]);
    const { user } = setup({ ...run, output: run.output && { ...run.output, unseen: { count: 3, total: 9, files: ['src/lon.ts', 'src/x\u202e.ts'] } } });
    const line = 'Phần thay đổi quá dài nên AI có thể chưa xem hết 3/9 file.';
    await user.click(await screen.findByText(line));
    screen.getByText('src/lon.ts');
    screen.getByText('src/x⟨U+202E⟩.ts');
    screen.getByText('và 1 file nữa');
    await user.click(screen.getByRole('button', { name: 'Sao chép Markdown' }));
    await screen.findByText('Đã sao chép.');
    const text = await navigator.clipboard.readText();
    expect(text.split('\n')).toEqual(['Nhận xét của AI cho PR #12, commit c0ffee1', '', line, '', '- `src/a.ts:2` **critical**: Thiếu kiểm rỗng `@\u2060an`', '- `src/a.ts:3` **major**: Tên chưa rõ', '- `src/a.ts:4` **major**: Trùng']);
  });

  it('không có nhận xét nào → không có nút sao chép', async () => {
    setup(fakeReviewRun(4, [fakeReviewer(1, [])]));
    await screen.findByRole('region', { name: /AI không có nhận xét nào$/ });
    expect(screen.queryByRole('button', { name: 'Sao chép Markdown' })).toBeNull();
  });

  it('AC-10-48: đọc PR khi mở màn và khi bấm "Đọc lại", không đọc khi quay lại cửa sổ; có commit mới thì báo', async () => {
    let head = HEAD;
    const { user, read } = setup(fakeReviewRun(4, [fakeReviewer(1, [])]), { head: () => head });
    await screen.findByText('PR chưa có commit mới.');
    screen.getByText('PR #12, xem ở commit ccccccc');
    expect(read).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
    head = 'd'.repeat(40);
    await user.click(screen.getByRole('button', { name: 'Đọc lại' }));
    await screen.findByText(/^PR có commit mới mà AI chưa xem\./);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it.each([['pr_not_open', 'PR đã đóng hoặc đã gộp.'], ['offline', 'Chưa đọc được PR nên chưa biết có commit mới hay không.']] as const)('đọc PR lỗi %s → nói rõ, kết quả vẫn hiện', async (error, text) => {
    const { engine, user } = setup(fakeReviewRun(4, [fakeReviewer(1, FOUND)]));
    await screen.findByText('PR chưa có commit mới.');
    engine.handle('pr.source', () => ({ ok: false, error }));
    await user.click(screen.getByRole('button', { name: 'Đọc lại' }));
    await screen.findByText(text);
    expect(within(screen.getByRole('region', { name: /^Reviewer 1/ })).getAllByRole('row')).toHaveLength(4);
  });

  it('tiếng Nhật: không có 合格, 不合格', async () => {
    setup(fakeReviewRun(4, [fakeReviewer(1, FOUND), fakeReviewer(2, [])]), { lng: 'ja' });
    await screen.findByRole('region', { name: /重大 1 件 · 重要 2 件$/ });
    screen.getByRole('region', { name: /AI による指摘はありません$/ });
    expect(screen.queryByText(/合格/)).toBeNull();
  });
});
