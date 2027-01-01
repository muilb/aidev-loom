// @vitest-environment jsdom
// Mở và đóng sprint trên màn (F17 R8, AC-17-25; T-17-21), trong app thật với engine giả.
import { ApiFailure, apiError } from '@aidev/contracts';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { defaultFakeBoard, fakeId } from '../src/screens/board/fake-data.ts';
import { openBoard, WEB } from './f17-board-helpers.tsx';
import { installDomStubs } from './shell/helpers.tsx';

beforeAll(installDomStubs);
afterEach(cleanup);

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const OPEN = fakeId('S', 3);

/** Sprint 3 còn đúng các thẻ có số này. */
function boardWith(...numbers: number[]) {
  const board = defaultFakeBoard();
  return { ...board, cards: board.cards.filter(({ card }) => card.state === 'backlog' || numbers.includes(card.number)) };
}

describe('đóng sprint', () => {
  it('AC-17-25: thẻ "Sẵn sàng" chọn về backlog, thẻ đang làm và chờ review chỉ sang sprint sau; bảng chuyển sang sprint mới', async () => {
    const { user, sent } = await openBoard();
    await user.click(button('Đóng sprint…'));
    const list = screen.getByRole('list', { name: 'Thẻ chưa xong' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    expect(within(list).getAllByRole('combobox')).toHaveLength(1);
    expect(field('Mở luôn sprint sau')).toMatchObject({ checked: true, disabled: true });
    await user.selectOptions(field('Chỗ cho WS-12'), 'Về Backlog');
    expect(field('Tên sprint').value).toBe('Sprint 4');
    await user.click(button('Đóng và mở sprint sau'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent('board.sprint.close')).toEqual([
      { projectId: WEB, sprintId: OPEN, next: expect.objectContaining({ name: 'Sprint 4' }), toBacklog: [fakeId('C', 12)], toNext: [fakeId('C', 9), fakeId('C', 11)] },
    ]);
    expect((await screen.findByRole('button', { name: /^Sprint 4/ })).getAttribute('aria-current')).toBe('true');
    expect(await screen.findByText('Màn tìm kiếm')).toBeTruthy();
    expect(screen.queryByText('Đổi màu nút')).toBeNull();
  });

  it('không thẻ nào sang sprint sau thì đóng được mà không mở sprint mới; sau đó nút thành "Mở sprint…"', async () => {
    const { user, sent } = await openBoard({ board: boardWith(12) });
    await user.click(button('Đóng sprint…'));
    await user.selectOptions(field('Chỗ cho WS-12'), 'Về Backlog');
    expect(screen.queryByLabelText('Tên sprint')).toBeNull();
    await user.click(button('Đóng sprint'));
    expect(await screen.findByRole('button', { name: 'Mở sprint…' })).toBeTruthy();
    expect(sent('board.sprint.close')).toEqual([{ projectId: WEB, sprintId: OPEN, next: null, toBacklog: [fakeId('C', 12)], toNext: [] }]);
  });

  it('thẻ vừa đổi ở nơi khác → bị từ chối, hộp giữ nguyên chữ đã nhập và nói rõ lý do', async () => {
    const { user, engine } = await openBoard();
    engine.handle('board.sprint.close', () => {
      throw new ApiFailure(apiError('conflict', 'fake', { reason: 'sprint_cards' }));
    });
    await user.click(button('Đóng sprint…'));
    await user.type(field('Mục tiêu'), 'Ổn định');
    await user.click(button('Đóng và mở sprint sau'));
    expect((await screen.findByRole('alert')).textContent).toContain('vừa đổi ở nơi khác');
    expect(field('Mục tiêu').value).toBe('Ổn định');
  });
});

describe('mở sprint', () => {
  it('chưa có sprint mở: nhập tên và ngày; ngày ngược thì khoá nút và báo ở đúng ô', async () => {
    const { user, sent } = await openBoard({ board: { ...boardWith(), sprints: [] } });
    await user.click(button('Mở sprint…'));
    expect(button('Mở sprint').disabled).toBe(true);
    expect(screen.getByText('Nhập tên, tối đa 100 ký tự.').className).toBe('sh-hint');
    await user.type(field('Tên sprint'), 'Sprint 1');
    fireEvent.change(field('Ngày bắt đầu'), { target: { value: '2027-01-10' } });
    fireEvent.change(field('Ngày kết thúc'), { target: { value: '2027-01-09' } });
    expect(screen.getByText('Ngày kết thúc phải từ ngày bắt đầu trở đi.')).toBeTruthy();
    expect(button('Mở sprint').disabled).toBe(true);
    fireEvent.change(field('Ngày kết thúc'), { target: { value: '2027-01-20' } });
    await user.click(button('Mở sprint'));
    expect(await screen.findByRole('button', { name: 'Đóng sprint…' })).toBeTruthy();
    expect(sent('board.sprint.open')).toEqual([{ projectId: WEB, sprint: { name: 'Sprint 1', goal: '', startsOn: '2027-01-10', endsOn: '2027-01-20' } }]);
  });
});
