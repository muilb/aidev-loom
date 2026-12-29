// @vitest-environment jsdom
// Nút trên thẻ cho việc tự làm và review (F17 R19, R21, R22, R26; T-17-23), trong app thật với engine giả. Người dùng máy này là An.
import type { Card, ClaimView } from '@aidev/contracts';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { defaultFakeBoard, FAKE_MEMBERS, fakeCard, fakeClaim, fakeId } from '../src/screens/board/fake-data.ts';
import { openBoard, WEB } from './f17-board-helpers.tsx';
import { installDomStubs } from './shell/helpers.tsx';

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
});
