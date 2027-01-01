// @vitest-environment jsdom
// Nút trên thẻ cho việc tự làm và review (F17 R19, R21, R22, R26; T-17-23), trong app thật với engine giả. Người dùng máy này là An.
import type { Card, ClaimView } from '@aidev/contracts';
import { ApiFailure, apiError } from '@aidev/contracts';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { defaultFakeBoard, FAKE_MEMBERS, fakeCard, fakeClaim, fakeId } from '../src/screens/board/fake-data.ts';
import { FAKE_PR_REPO, createFakePrs } from '../src/dialogs/new-session/from-pr/fake.ts';
import { openBoard, WEB } from './f17-board-helpers.tsx';
import { installDomStubs } from './shell/helpers.tsx';

// Hộp Session mới nhớ workflow dùng cho PR lần trước.
beforeEach(() => localStorage.clear());
beforeAll(installDomStubs);
afterEach(cleanup);

const { an, binh } = FAKE_MEMBERS;
const PR = 'https://example.test/web-shop/pull/30';
const panel = () => screen.getByRole('complementary', { name: /^WS-30/ });
const names = () => within(panel()).getAllByRole('button').map((b) => b.textContent);
const click = (name: string, root: HTMLElement = panel()) => within(root).getByRole<HTMLButtonElement>('button', { name });

async function openCard(over: Partial<Card>, claim: ClaimView | null = null) {
  const board = defaultFakeBoard();
  board.cards.push(fakeCard(30, { title: 'Thẻ thử', assigneeId: an, sprintId: fakeId('S', 3), ...over }, claim));
  const r = await openBoard({ board });
  await r.user.click(screen.getByRole('button', { name: 'Thẻ thử' }));
  return r;
}
const at = (expectedRev = 1) => ({ projectId: WEB, cardId: fakeId('C', 30), expectedRev });

describe('nút trên thẻ', () => {
  it('AC-17-26: việc tự làm: Bắt đầu không tạo session, dán link → "Chờ review"; focus ở lại khung thẻ', async () => {
    const { user, sent } = await openCard({ state: 'ready' });
    await user.click(click('Bắt đầu'));
    const link = await within(panel()).findByLabelText('Link PR');
    expect(document.activeElement).toBe(panel());
    expect(sent('board.card.start')).toEqual([at()]);
    await user.type(link, 'javascript:alert(1)');
    expect(click('Chuyển sang "Chờ review"').disabled).toBe(true);
    expect(within(panel()).getByText('Nhập link https, không kèm tên hay mật khẩu.')).toBeTruthy();
    await user.clear(link);
    await user.type(link, `${PR.replace('https:', 'http:')}{Enter}`);
    expect(within(panel()).getByText('Chỉ nhận link https.')).toBeTruthy();
    expect(sent('board.card.setPrLink')).toEqual([]);
    await user.clear(link);
    await user.type(link, ` ${PR} {Enter}`);
    expect(await within(panel()).findByText(/cần thành viên khác xác nhận xong/)).toBeTruthy();
    expect(sent('board.card.setPrLink')).toEqual([{ projectId: WEB, cardId: fakeId('C', 30), prUrl: PR }]);
    expect(within(panel()).getByRole('link', { name: PR })).toBeTruthy();
  });

  it('T-06-70: máy thiếu agent cho một bước → nói lý do và chỗ sửa, thẻ ở nguyên "Sẵn sàng"', async () => {
    const { user, engine } = await openCard({ state: 'ready' });
    engine.handle('board.card.start', () => { throw new ApiFailure(apiError('validation_failed', 'x', { reason: 'agent_unavailable' })); });
    await user.click(click('Bắt đầu'));
    expect((await within(panel()).findByRole('alert')).textContent).toBe('Máy này chưa có agent cho một bước của workflow, nên chưa bắt đầu. Xem Settings › Agent.');
    expect(click('Bắt đầu').disabled).toBe(false);
  });

  it('Esc trong hộp "Trả lại" chỉ đóng hộp, khung thẻ còn nguyên', async () => {
    const { user, sent } = await openCard({ state: 'doing' }, fakeClaim());
    await user.click(click('Trả lại'));
    await user.type(within(screen.getByRole('dialog')).getByLabelText('Lý do trả lại'), 'x{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(panel()).toBeTruthy();
    expect(sent('board.card.release')).toEqual([]);
  });

  it('Trả lại đòi lý do; bị từ chối thì chữ vẫn còn trong hộp', async () => {
    const { user, fake, engine, sent } = await openCard({ state: 'doing' }, fakeClaim());
    engine.handle('board.card.release', ((i: never) => {
      engine.handle('board.card.release', fake.handlers['board.card.release'] as never);
      fake.editElsewhere(WEB, fakeId('C', 30), { size: 'M' });
      return fake.handlers['board.card.release'](i);
    }) as never);
    await user.click(click('Trả lại'));
    const box = screen.getByRole('dialog');
    expect(click('Trả lại', box).disabled).toBe(true);
    await user.type(within(box).getByLabelText('Lý do trả lại'), 'Bận việc khác');
    await user.click(click('Trả lại', box));
    expect((await within(box).findByRole('alert')).textContent).toContain('vừa được sửa ở nơi khác');
    await user.click(click('Trả lại', box));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent('board.card.release').at(-1)).toEqual({ ...at(2), reason: 'Bận việc khác' });
    await waitFor(() => expect(names()).toContain('Bắt đầu'));
  });

  it('Xác nhận xong hiện lại điều kiện và PR; Cần sửa đưa lý do vào thẻ', async () => {
    const { user, sent } = await openCard({ state: 'review', assigneeId: binh, prUrl: PR });
    await user.click(click('Xác nhận xong'));
    const box = screen.getByRole('dialog');
    expect(within(box).getByText('Test đạt')).toBeTruthy();
    expect(within(box).getByRole('link', { name: PR })).toBeTruthy();
    await user.click(click('Để sau', box));
    await user.click(click('Cần sửa'));
    await user.type(screen.getByLabelText('Phần cần sửa'), 'Thiếu test');
    await user.click(click('Cần sửa', screen.getByRole('dialog')));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Một ở phần cần sửa, một ở lịch sử.
    await waitFor(() => expect(within(panel()).getAllByText('Thiếu test')).toHaveLength(2));
    expect(sent('board.card.review')).toEqual([{ ...at(), verdict: 'rework', reason: 'Thiếu test' }]);
  });

  it('xác nhận xong thì thẻ sang Xong và hết nút', async () => {
    const { user, sent } = await openCard({ state: 'review', assigneeId: binh, prUrl: PR });
    await user.click(click('Xác nhận xong'));
    await user.click(click('Xác nhận xong', screen.getByRole('dialog')));
    await waitFor(() => expect(names()).toEqual(['×', 'Gửi']));
    expect(sent('board.card.review')).toEqual([{ ...at(), verdict: 'done', confirmed: true }]);
  });

  describe('AC-17-62: "Nhờ AI review"', () => {
    const PR12 = `${FAKE_PR_REPO}/12`;
    const CARD = fakeId('C', 30);
    const card = { title: 'Thẻ thử', request: 'Làm theo mô tả.', criteria: ['Test đạt'], rework: [], comments: [{ id: fakeId('T', 1), author: 'Bình', at: 1, text: 'Xem cả phần thuế' }] };
    async function openReview(onCard: typeof card | null = card, unreadable = false) {
      const r = await openCard({ state: 'review', assigneeId: an, prUrl: PR12 });
      for (const [name, handler] of Object.entries(createFakePrs({ card: (id) => {
        if (unreadable) throw new ApiFailure(apiError('conflict', 'Chưa đọc được thẻ', { reason: 'card_unreadable' }));
        return id === CARD ? onCard : null;
      } }))) r.engine.handle(name as 'pr.source', handler as never);
      await r.user.click(click('Nhờ AI review'));
      return { ...r, box: await screen.findByRole('dialog', { name: 'Session mới' }) };
    }

    it('người phụ trách bấm → hộp Session mới có PR, workflow, yêu cầu, chữ của thẻ và bình luận; bắt đầu gửi mã thẻ, không gửi lệnh nào cho trạm', async () => {
      const { user, sent, engine, box } = await openReview();
      const text = await within(box).findByRole('group', { name: 'Agent sẽ nhận' });
      for (const part of ['Làm theo mô tả.', 'Test đạt', 'Xem cả phần thuế', 'by "Bình"']) expect(text.textContent).toContain(part);
      expect(within(box).getByRole<HTMLTextAreaElement>('textbox', { name: /^Yêu cầu/ }).value).toBe('Review PR #12');
      expect((await within(box).findByRole<HTMLInputElement>('radio', { name: /^Review PR/ })).checked).toBe(true);
      const start = within(box).getByRole('button', { name: /Bắt đầu/ });
      await waitFor(() => expect(start.getAttribute('aria-disabled')).toBe('false'));
      await user.click(start);
      await waitFor(() => expect(sent('session.create')).toMatchObject([{ projectId: WEB, workflowId: 'review-pr', request: 'Review PR #12', fromPr: { prUrl: PR12, cardId: CARD } }]));
      expect(engine.calls.filter((c) => c.name.startsWith('board.card.'))).toEqual([]);
    });

    it.each([
      ['no_card', 'Thẻ không còn "Chờ review" với PR này, hoặc đã bị xoá. Chỉ còn dùng được PR.'],
      ['card_unreadable', 'Chưa đọc được thẻ từ trạm. Hãy đọc lại, hoặc chỉ dùng PR.'],
    ])('thẻ hỏng đúng lúc bấm "Bắt đầu" (%s) → có ngay nút "Chỉ dùng PR, bỏ nội dung thẻ"; bấm thì câu lỗi mất, bắt đầu được chỉ với PR', async (reason, said) => {
      const { engine, user, sent, box: first } = await openReview();
      const begin = within(first).getByRole('button', { name: /Bắt đầu/ });
      await waitFor(() => expect(begin.getAttribute('aria-disabled')).toBe('false'));
      expect(within(first).queryByRole('button', { name: 'Chỉ dùng PR, bỏ nội dung thẻ' })).toBeNull();
      engine.handle('session.create', () => { throw new ApiFailure(apiError('conflict', 'thẻ hỏng', { reason })); });
      await user.click(begin);
      // Hộp đóng lúc tạo ở nền, rồi mở lại kèm lỗi.
      expect((await screen.findByRole('alert')).textContent).toBe(said);
      const box = await screen.findByRole('dialog', { name: 'Session mới' });
      const start = within(box).getByRole('button', { name: /Bắt đầu/ });
      const reads = sent('pr.source').length;
      await user.click(within(box).getByRole('button', { name: 'Chỉ dùng PR, bỏ nội dung thẻ' }));
      expect(within(box).queryByRole('alert')).toBeNull();
      expect(document.activeElement?.classList.contains('fp-body')).toBe(true);
      await waitFor(() => expect(start.getAttribute('aria-disabled')).toBe('false'));
      expect(sent('pr.source').slice(reads)).toEqual([{ projectId: WEB, prUrl: PR12 }]);
      await user.click(start);
      await waitFor(() => expect(sent('session.create')).toHaveLength(2));
      expect(JSON.stringify(sent('session.create')[1])).not.toContain('cardId');
    });

    it('chọn PR khác trong hộp → không gửi nội dung thẻ nữa', async () => {
      const { user, sent, box } = await openReview();
      await user.click(await within(box).findByRole('button', { name: 'Chọn PR khác' }));
      await user.click(await within(box).findByRole('button', { name: /#11/ }));
      await waitFor(() => expect(within(box).getByRole('group', { name: 'Agent sẽ nhận' }).textContent).not.toContain('Xem cả phần thuế'));
      expect(sent('pr.source').at(-1)).toEqual({ projectId: WEB, prUrl: `${FAKE_PR_REPO}/11` });
    });

    it.each([
      ['thẻ vừa rời "Chờ review"', false, 'Thẻ không còn "Chờ review" với PR này, hoặc đã bị xoá. Chỉ còn dùng được PR.'],
      ['chưa đọc được thẻ từ trạm', true, 'Chưa đọc được thẻ từ trạm. Hãy đọc lại, hoặc chỉ dùng PR.'],
    ])('%s → báo đúng lý do, chưa bắt đầu được; bấm "Chỉ dùng PR, bỏ nội dung thẻ" → đọc lại PR không kèm thẻ, giữ yêu cầu đã gõ, bắt đầu được', async (_, unreadable, said) => {
      const { user, sent, box } = await openReview(null, unreadable);
      expect((await within(box).findByRole('alert')).textContent).toBe(said);
      const start = within(box).getByRole('button', { name: /Bắt đầu/ });
      expect(start.getAttribute('aria-disabled')).toBe('true');
      // Dòng cạnh nút Bắt đầu nói cùng lý do, không đổ cho PR.
      expect(document.getElementById(start.getAttribute('aria-describedby') ?? '')?.textContent).toBe(said);
      const request = within(box).getByRole<HTMLTextAreaElement>('textbox', { name: /^Yêu cầu/ });
      await user.type(request, ', kỹ phần thuế');
      await user.click(within(box).getByRole('button', { name: 'Chỉ dùng PR, bỏ nội dung thẻ' }));
      const text = await within(box).findByRole('group', { name: 'Agent sẽ nhận' });
      expect(text.textContent).toContain('Báo lỗi ngay khi email sai dạng.');
      expect(within(box).queryByRole('alert')).toBeNull();
      expect(within(box).queryByRole('button', { name: 'Chỉ dùng PR, bỏ nội dung thẻ' })).toBeNull();
      // Nút vừa bấm mất: focus ở lại trong phần chọn PR (NFR-09).
      expect(document.activeElement?.classList.contains('fp-body')).toBe(true);
      expect(sent('pr.source').at(-1)).toEqual({ projectId: WEB, prUrl: PR12 });
      await waitFor(() => expect(start.getAttribute('aria-disabled')).toBe('false'));
      await user.click(start);
      await waitFor(() => expect(sent('session.create')).toHaveLength(1));
      expect(sent('session.create')[0]).toMatchObject({ request: 'Review PR #12, kỹ phần thuế', fromPr: { prUrl: PR12 } });
      expect(JSON.stringify(sent('session.create'))).not.toContain('cardId');
    });
  });
});
