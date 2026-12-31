// @vitest-environment jsdom
// T-10-65: màn chọn, xem trước rồi đăng nhận xét lên PR (F10 R21–R23; AC-10-56, 58, 59, 60, 62 phần giao diện) trên engine giả, không gọi GitHub.
import { composePrReview, type PrReviewDraft, prReviewHashInput, type SessionDetail } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { sha256 } from '../../components/sha256.ts';
import { visibleCode } from '../../components/visibleText.ts';
import { createFakeEngine } from '../../dev/fake-engine.ts';
import { createFakePrs } from '../../dialogs/new-session/from-pr/fake.ts';
import { fakeReviewer, fakeReviewFinding, fakeReviewRun, registerFakeReviews } from '../sessions/fake/reviews.ts';
import { fakeSession } from '../sessions/fake/sessions.ts';
import { renderWithEngine } from '../sessions/test-utils.tsx';
import { FAKE_REVIEW_PR, FAKE_REVIEW_URL, fakeDraft, fakePostItem, refusePost, registerFakePrPost } from './fake.ts';
import { PrHead } from './PrHead.tsx';

afterEach(cleanup);

const base = (): SessionDetail => ({ ...fakeSession({ n: 1, state: 'succeeded', endedAt: 1, projectId: '01PR0000000000000000000000' }), fromPr: { prUrl: FAKE_REVIEW_PR, number: 12, headSha: 'c'.repeat(40) } });

interface Options { session?: SessionDetail; post?: Parameters<typeof registerFakePrPost>[2]; lng?: 'vi' | 'ja'; found?: boolean }
function setup(draft: PrReviewDraft = fakeDraft(), { session = base(), post, lng, found = true }: Options = {}) {
  const engine = createFakeEngine();
  registerFakeReviews(engine, new Map([[session.id, [fakeReviewRun(4, [fakeReviewer(1, found ? [fakeReviewFinding(1, 'a')] : [])])]]]));
  engine.handle('pr.source', createFakePrs()['pr.source']);
  const fake = registerFakePrPost(engine, draft, post);
  renderWithEngine(<PrHead session={session} />, { engine, ...(lng ? { lng } : {}) });
  const user = userEvent.setup();
  const open = async () => {
    await user.click(await screen.findByRole('button', { name: lng === 'ja' ? 'PR に投稿' : 'Đăng lên PR' }));
    await screen.findByRole('list', { name: lng === 'ja' ? '指摘一覧' : 'Các nhận xét' });
  };
  const reads = () => engine.calls.filter((c) => c.name === 'pr.review.draft').length;
  return { engine, user, open, reads, ...fake };
}
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const preview = () => within(screen.getByRole('region', { name: 'Sẽ đăng đúng như sau' }));
const blocks = () => [...screen.getByRole('region', { name: 'Sẽ đăng đúng như sau' }).querySelectorAll('pre')].map((p) => p.textContent);
const row = (n: number) => within(screen.getByRole('checkbox', { name: new RegExp(`^Nhận xét ${n} `) }).closest('li') as HTMLElement);

describe('Đăng lên PR (T-10-65)', () => {
  it('R21: nút chỉ có khi session đã kết thúc và có nhận xét; mở hộp mới đọc PR', async () => {
    const one = setup();
    await screen.findByRole('button', { name: 'Đăng lên PR' });
    expect(one.reads()).toBe(0);
    for (const o of [{ session: { ...base(), state: 'running' as const, endedAt: null } }, { found: false }] as Options[]) {
      cleanup();
      const { engine } = setup(fakeDraft(), o);
      await screen.findByRole('button', { name: 'Đọc lại' });
      // Session đang chạy thì không nạp phần đăng, nên cũng không đọc kết quả review.
      if (!o.session) await waitFor(() => expect(engine.calls.some((c) => c.name === 'session.reviews')).toBe(true));
      await act(() => new Promise((r) => setTimeout(r, 50)));
      expect(screen.queryByRole('button', { name: 'Đăng lên PR' })).toBeNull();
    }
  });

  it('AC-10-56, AC-10-62: thấy PR, tài khoản và đúng từng ký tự; mã băm gửi đi là của bản đang hiện; xong thì có link', async () => {
    const draft = fakeDraft();
    const { user, open, sent } = setup(draft);
    await open();
    screen.getByText('Đăng bằng tài khoản GitHub an-nguyen. Không tính là duyệt hay yêu cầu sửa.');
    expect(row(3).getByRole<HTMLInputElement>('checkbox').checked).toBe(false);
    row(2).getByText('Nằm ở phần chung vì PR không đổi dòng này.');
    expect(row(1).queryByText(/^Nằm ở phần chung/)).toBeNull();
    const text = row(1).getByRole('textbox', { name: 'Chữ của nhận xét 1' });
    await user.clear(text);
    await user.type(text, 'Sửa giúp @binh');
    await user.type(screen.getByLabelText(/^Lời của bạn/), 'Nhìn chung ổn.');
    const items = [{ ...draft.items[0], text: 'Sửa giúp @binh' }, { ...draft.items[1], text: draft.items[1]?.message }] as Parameters<typeof composePrReview>[0]['items'];
    const shown = composePrReview({ items, summary: 'Nhìn chung ổn.', account: 'an-nguyen', locale: 'vi', postId: '01P00000000000000000000001', diff: draft.diff ?? {} });
    expect(blocks()).toEqual([shown.body, ...shown.comments.map((c) => c.body)].map(visibleCode));
    expect(blocks()[1]).toBe('**critical**: Sửa giúp `@⟨U+2060⟩binh`');
    preview().getByText('src/mail.ts:12');
    await user.click(button('Đăng 2 nhận xét'));
    await screen.findByText('Đã đăng 2 nhận xét lên PR.');
    screen.getByRole('link', { name: FAKE_REVIEW_URL });
    expect(screen.queryByText(/^Chọn và sửa nhận xét/)).toBeNull();
    expect(sent).toEqual([{ sessionId: base().id, items: items.map(({ id, text: x }) => ({ id, text: x })), summary: 'Nhìn chung ổn.', postId: '01P00000000000000000000001', previewHash: await sha256(prReviewHashInput(shown)) }]);
  });

  it('R21: bỏ chọn từng nhận xét thì bản xem trước mất nhận xét đó; bỏ hết thì không đăng được', async () => {
    const { user, open } = setup();
    await open();
    await user.click(row(1).getByRole('checkbox'));
    expect(blocks()).toHaveLength(1);
    expect(blocks()[0]).not.toContain('Email rỗng');
    await user.click(row(2).getByRole('checkbox'));
    screen.getByText('Chọn ít nhất một nhận xét.');
    expect(button('Đăng 0 nhận xét').disabled).toBe(true);
  });

  it('R22: máy không còn commit của PR → mọi nhận xét ở phần chung và nói rõ vì sao; nhận xét không có file, không có dòng cũng vậy', async () => {
    const { open } = setup(fakeDraft({ diff: null, items: [fakePostItem(1, 'a'), fakePostItem(2, 'b', { line: null }), fakePostItem(3, 'c', { file: null, line: null })] }));
    await open();
    screen.getByText(/^Máy này không còn commit của PR nên app không biết dòng nào gắn được\./);
    expect([1, 2, 3].map((n) => row(n).getByText(/^Nằm ở phần chung/).textContent)).toEqual([
      'Nằm ở phần chung vì máy này không còn commit của PR.', 'Nằm ở phần chung vì nhận xét không chỉ ra dòng nào.', 'Nằm ở phần chung vì nhận xét không thuộc file nào.',
    ]);
    expect(blocks()).toHaveLength(1);
  });

  it('AC-10-59: có commit mới → phải đánh dấu đồng ý mới đăng được; thêm commit nữa thì hỏi lại', async () => {
    const { user, open, sent, set } = setup(fakeDraft({ newCommits: 2, prHead: 'd'.repeat(40) }));
    await open();
    expect(button('Đăng 2 nhận xét').disabled).toBe(true);
    await user.click(screen.getByRole('checkbox', { name: 'Vẫn đăng, dù PR có 2 commit mới AI chưa xem' }));
    expect(button('Đăng 2 nhận xét').disabled).toBe(false);
    set({ newCommits: 3, prHead: 'e'.repeat(40) });
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Đọc lại' }));
    await user.click(await screen.findByRole('checkbox', { name: 'Vẫn đăng, dù PR có 3 commit mới AI chưa xem', checked: false }));
    // Đẩy đè: số commit mới vẫn là 3 nhưng PR đã khác.
    set({ prHead: 'f'.repeat(40) });
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Đọc lại' }));
    await user.click(await screen.findByRole('checkbox', { name: 'Vẫn đăng, dù PR có 3 commit mới AI chưa xem', checked: false }));
    await user.click(button('Đăng 2 nhận xét'));
    await screen.findByText('Đã đăng 2 nhận xét lên PR.');
    expect(sent.map((s) => s.allowPrHead)).toEqual(['f'.repeat(40)]);
  });

  it.each([[{ state: 'merged' }, /^PR đã đóng hoặc đã gộp/], [{ account: null, state: null, newCommits: null, prHead: null }, /^Chưa đọc được PR hoặc tài khoản/], [{ last: { state: 'sending', reviewUrl: null } }, /^Đang có một lần đăng khác/]] as [Partial<PrReviewDraft>, RegExp][])('AC-10-59: %o → không đăng được, nói rõ vì sao', async (patch, text) => {
    const { open } = setup(fakeDraft(patch));
    await open();
    screen.getByText(text);
    expect(button('Đăng 2 nhận xét').disabled).toBe(true);
  });

  it('AC-10-58: chưa chắc đã đăng → nút là "Kiểm tra lại", app không tự gửi; PR đã gộp vẫn kiểm tra được; tìm thấy thì nói rõ', async () => {
    let tries = 0;
    const { user, open, sent, set, reads } = setup(fakeDraft(), { post: () => (++tries === 1 ? refusePost('unconfirmed') : { result: 'found', reviewUrl: FAKE_REVIEW_URL, count: 2 }) });
    await open();
    set({ last: { state: 'unknown', reviewUrl: null }, state: 'merged' });
    await user.click(button('Đăng 2 nhận xét'));
    await waitFor(() => button('Kiểm tra lại'));
    expect(screen.getByRole('alert').textContent).toMatch(/^Chưa biết GitHub đã nhận hay chưa\./);
    expect(screen.queryByText(/^Chưa chắc lần đăng trước/)).toBeNull();
    await user.click(button('Đóng'));
    await open();
    await screen.findByText(/^Chưa chắc lần đăng trước đã lên PR\./);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Đăng \d/ })).toBeNull();
    expect([sent.length, reads()]).toEqual([1, 3]);
    await user.click(button('Kiểm tra lại'));
    await screen.findByText('Lần đăng trước đã lên PR, có 2 nhận xét. App không đăng thêm.');
    screen.getByRole('link', { name: FAKE_REVIEW_URL });
  });

  it('AC-10-58: "Kiểm tra lại" tìm thấy bản cũ → chữ vừa sửa cho nhận xét chưa đăng còn nguyên khi mở lại', async () => {
    const { user, open, set } = setup(fakeDraft({ last: { state: 'unknown', reviewUrl: null } }), { post: () => ({ result: 'found', reviewUrl: FAKE_REVIEW_URL, count: 1 }) });
    await open();
    await user.type(row(2).getByRole('textbox'), ' Sửa sau.');
    set({ last: { state: 'posted', reviewUrl: FAKE_REVIEW_URL } });
    await user.click(button('Kiểm tra lại'));
    await screen.findByText('Lần đăng trước đã lên PR, có 1 nhận xét. App không đăng thêm.');
    await user.click(button('Đóng'));
    await open();
    expect(row(2).getByRole<HTMLTextAreaElement>('textbox').value).toMatch(/ Sửa sau\.$/);
  });

  it.each([['để nguyên', '', ''], ['sửa thêm', ' Thêm ý.', 'Nhìn chung ổn. Thêm ý.']])('AC-10-58: gửi mà chưa chắc, rồi "Kiểm tra lại" thấy đã lên PR; "Lời của bạn" %s → mở lại còn đúng phần chưa đăng', async (_n, more, left) => {
    let tries = 0;
    const { user, open, set } = setup(fakeDraft(), { post: ({ postId }) => (++tries === 1 ? refusePost('unconfirmed', '', { postId }) : { result: 'found', reviewUrl: FAKE_REVIEW_URL, count: 2 }) });
    const summary = () => screen.getByLabelText<HTMLTextAreaElement>(/^Lời của bạn/);
    await open();
    await user.type(summary(), 'Nhìn chung ổn.');
    set({ last: { state: 'unknown', reviewUrl: null } });
    await user.click(button('Đăng 2 nhận xét'));
    await screen.findByText(/^Chưa biết GitHub đã nhận hay chưa\./);
    await waitFor(() => button('Kiểm tra lại'));
    expect(summary().value).toBe('Nhìn chung ổn.');
    if (more) await user.type(summary(), more);
    set({ last: { state: 'posted', reviewUrl: FAKE_REVIEW_URL } });
    await user.click(button('Kiểm tra lại'));
    await screen.findByText('Lần đăng trước đã lên PR, có 2 nhận xét. App không đăng thêm.');
    await user.click(button('Đóng'));
    await open();
    expect(summary().value).toBe(left);
  });

  it.each(['rejected', 'preview_changed', 'unconfirmed'])('AC-10-60: lần bấm bị từ chối (%s) chưa gửi gì → "Kiểm tra lại" thấy bản của cửa sổ khác thì "Lời của bạn" vẫn còn', async (reason) => {
    let tries = 0;
    const { user, open, set } = setup(fakeDraft(), { post: () => (++tries === 1 ? refusePost(reason) : { result: 'found', reviewUrl: FAKE_REVIEW_URL, count: 2 }) });
    await open();
    await user.type(screen.getByLabelText(/^Lời của bạn/), 'Nhìn chung ổn.');
    set({ last: { state: 'unknown', reviewUrl: null } });
    await user.click(button('Đăng 2 nhận xét'));
    await user.click(await screen.findByRole('button', { name: 'Kiểm tra lại' }));
    await screen.findByText('Lần gửi trước đã lên PR với 2 nhận xét. App không gửi thêm gì.');
    await user.click(button('Đóng'));
    await open();
    expect(screen.getByLabelText<HTMLTextAreaElement>(/^Lời của bạn/).value).toBe('Nhìn chung ổn.');
  });

  it('R23: cửa sổ khác vừa đăng → chưa gửi gì, nhận xét đó có nhãn và hết được chọn, dù trước đó tự chọn tay', async () => {
    const items = fakeDraft().items;
    const { user, open, set } = setup(fakeDraft(), { post: () => refusePost('preview_changed') });
    await open();
    await user.click(row(3).getByRole('checkbox'));
    set({ items: items.map((i, n) => ({ ...i, posted: n === 2 })) });
    await user.click(button('Đăng 3 nhận xét'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/^Nội dung vừa đổi nên chưa đăng gì\./);
    await row(3).findByText('Đã đăng');
    expect(row(3).getByRole<HTMLInputElement>('checkbox').checked).toBe(false);
    button('Đăng 2 nhận xét');
  });

  it('AC-10-60: vượt trần → nêu đúng nhận xét vượt, không cắt chữ', async () => {
    const { open } = setup(fakeDraft({ items: [fakePostItem(1, 'a'), fakePostItem(2, '@a '.repeat(1000)), ...Array.from({ length: 49 }, (_, i) => fakePostItem(i + 3, 'b'))] }));
    await open();
    screen.getByText('Đã chọn 51 nhận xét, tối đa 50.');
    screen.getByText('Nhận xét 2 dài 5.999 ký tự, tối đa 4.000.');
    expect(button('Đăng 51 nhận xét').disabled).toBe(true);
  });

  it('AC-10-60: GitHub từ chối → hiện lý do; lựa chọn và chữ đã sửa còn nguyên, cả khi đóng rồi mở lại; đăng xong thì bỏ', async () => {
    let tries = 0;
    const { user, open } = setup(fakeDraft(), { post: () => (++tries === 1 ? refusePost('rejected', 'Line could not be resolved') : { result: 'posted', reviewUrl: FAKE_REVIEW_URL, count: 1 }) });
    await open();
    await user.click(row(2).getByRole('checkbox'));
    await user.type(row(1).getByRole('textbox'), ' Thêm.');
    await user.click(button('Đăng 1 nhận xét'));
    expect((await screen.findByRole('alert')).textContent).toBe('GitHub từ chối nên chưa đăng gì. Bạn vẫn dùng được Sao chép Markdown ở tab Kiểm tra. GitHub báo: Line could not be resolved');
    await user.click(button('Đóng'));
    await open();
    expect(row(1).getByRole<HTMLTextAreaElement>('textbox').value).toMatch(/ Thêm\.$/);
    await user.click(button('Đăng 1 nhận xét'));
    await screen.findByText('Đã đăng 1 nhận xét lên PR.');
    await user.click(button('Đóng'));
    await open();
    expect(row(1).getByRole<HTMLTextAreaElement>('textbox').value).not.toMatch(/Thêm/);
    button('Đăng 2 nhận xét');
  });

  it('R23: nhận xét đã đăng mang nhãn và không chọn sẵn; có link lần đăng gần nhất; Enter ở ô chọn không gửi gì', async () => {
    const { user, open, sent } = setup(fakeDraft({ items: [fakePostItem(12, 'a', { posted: true }), fakePostItem(13, 'b'), fakePostItem(14, 'c', { dismissed: true })], last: { state: 'posted', reviewUrl: FAKE_REVIEW_URL } }));
    await open();
    row(1).getByText('Đã đăng');
    row(3).getByText('Đã bỏ qua');
    screen.getByRole('link', { name: FAKE_REVIEW_URL });
    row(2).getByRole('checkbox').focus();
    await user.keyboard('{Enter}');
    expect(sent).toEqual([]);
    button('Đăng 1 nhận xét');
  });

  it('tiếng Nhật: câu mở đầu và nút theo ngôn ngữ app', async () => {
    const { open } = setup(fakeDraft(), { lng: 'ja' });
    await open();
    expect(screen.getByRole('region', { name: 'このとおりに投稿します' }).querySelector('pre')?.textContent).toMatch(/^aidev による AI レビューです。投稿前に an-nguyen が確認しました。/);
    button('2 件を投稿');
  });
});
