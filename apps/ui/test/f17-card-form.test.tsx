// @vitest-environment jsdom
// Form tạo và sửa thẻ (F17 R5, R28; T-17-20), trong app thật với engine giả.
import { ApiFailure, apiError, cardAgentRequest } from '@aidev/contracts';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { defaultFakeBoard, FAKE_MEMBERS, fakeCard, fakeId } from '../src/screens/board/fake-data.ts';
import { openBoard, WEB } from './f17-board-helpers.tsx';
import { installDomStubs } from './shell/helpers.tsx';

beforeAll(installDomStubs);
afterEach(cleanup);

const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });

describe('form thẻ', () => {
  it('thêm việc: thiếu mục thì báo ngay trong form, vẫn lưu được vào Backlog; lưu xong mở thẻ vừa tạo', async () => {
    const { user, sent } = await openBoard();
    await user.click(button('Thêm việc'));
    await user.type(field('Tiêu đề'), 'Thẻ mới');
    await user.type(field('Điều kiện xong'), 'một{Enter}hai');
    await user.selectOptions(field('Cỡ'), 'L');
    expect(screen.getByText(/Còn thiếu: yêu cầu, người phụ trách và cỡ S hoặc M/)).toBeTruthy();
    await user.click(button('Lưu'));
    expect(await screen.findByRole('complementary', { name: /^WS-15 Thẻ mới/ })).toBeTruthy();
    expect(sent('board.card.save')).toEqual([
      { projectId: WEB, draft: { title: 'Thẻ mới', request: '', criteria: ['một', 'hai'], assigneeId: null, size: 'L', mode: 'agent', workflow: 'implement' } },
    ]);
  });

  it('đếm ký tự theo lúc gõ, gồm cả lý do cần sửa, ở mọi trạng thái của thẻ; quá trần thì tô lỗi; việc tự làm không có trần này', async () => {
    const board = defaultFakeBoard();
    const rework = [{ reason: 'Thiếu test', prUrl: 'https://example.test/pull/1' }];
    const card = fakeCard(30, { title: 'Thẻ sửa', request: 'Làm A', criteria: ['Đạt'], state: 'doing', mode: 'agent', assigneeId: FAKE_MEMBERS.an, sprintId: board.sprints[1]?.id ?? null, rework });
    board.cards.push(card);
    const { user } = await openBoard({ board });
    await user.click(button('Thẻ sửa'));
    await user.click(button('Sửa'));
    const used = cardAgentRequest(card.card, { fromBase: true }).length;
    const count = (n: number) => screen.getByText(`${n.toLocaleString('vi-VN')} / 20.000 ký tự, tính chung yêu cầu, điều kiện xong và lý do cần sửa`);
    expect(count(used).className).toBe('sh-hint');
    await user.type(field('Yêu cầu'), ' và B');
    expect(count(used + 5)).toBeTruthy();
    fireEvent.change(field('Yêu cầu'), { target: { value: 'x'.repeat(20_000) } });
    expect(count(used - 5 + 20_000).className).toBe('sh-error-line');
    await user.selectOptions(field('Cách làm'), 'self');
    expect(screen.queryByText(/ 20.000 ký tự/)).toBeNull();
  });

  it('đóng khung giữa chừng → chữ còn nguyên khi mở lại; hoàn tác thì về bản đang lưu', async () => {
    const { user, sent } = await openBoard();
    await user.click(button('Lọc theo ngày'));
    await user.click(button('Sửa'));
    await user.type(field('Yêu cầu'), ' Thêm.');
    await user.keyboard('{Escape}');
    await user.click(button('Lọc theo ngày'));
    expect(field('Yêu cầu').value).toBe('Làm theo mô tả. Thêm.');
    await user.click(button('Hoàn tác'));
    expect(field('Yêu cầu').value).toBe('Làm theo mô tả.');
    expect(sent('board.card.save')).toEqual([]);
  });

  it('AC-17-29: người khác lưu trước → bị từ chối, thấy bản mới cạnh chữ đang viết, chữ không mất; chọn xong thì lưu được', async () => {
    const { user, engine, fake, sent } = await openBoard();
    const id = fakeId('C', 12);
    await user.click(button('Lọc theo ngày'));
    await user.click(button('Sửa'));
    await user.clear(field('Yêu cầu'));
    await user.type(field('Yêu cầu'), 'Chữ của tôi');
    // Bản mới tới trạm đúng lúc bấm Lưu.
    engine.handle('board.card.save', ((i: never) => {
      fake.editElsewhere(WEB, id, { request: 'Chữ của Bình', assigneeId: FAKE_MEMBERS.binh });
      engine.handle('board.card.save', fake.handlers['board.card.save'] as never);
      return fake.handlers['board.card.save'](i);
    }) as never);
    await user.click(button('Lưu'));
    const clash = await screen.findByRole('group', { name: 'Yêu cầu: hai bản khác nhau' });
    expect(within(clash).getByText('Chữ của Bình')).toBeTruthy();
    expect(field('Yêu cầu').value).toBe('Chữ của tôi');
    expect(field('Người phụ trách').value).toBe(FAKE_MEMBERS.binh);
    expect(button('Lưu').disabled).toBe(true);
    await user.click(button('Giữ chữ của tôi'));
    await user.click(button('Lưu'));
    await waitFor(() => expect(screen.queryByLabelText('Tiêu đề')).toBeNull());
    expect(sent('board.card.save').at(-1)).toMatchObject({ cardId: id, expectedRev: 2, draft: { request: 'Chữ của tôi', assigneeId: FAKE_MEMBERS.binh } });
  });

  it('(ja) thẻ đang làm không đổi được người phụ trách; thẻ xong không có nút sửa', async () => {
    const { user } = await openBoard({ lng: 'ja' });
    await user.click(button('Màn tìm kiếm'));
    await user.click(button('編集'));
    expect(field('担当者').disabled).toBe(true);
    await user.click(button('Đổi màu nút'));
    expect(screen.queryByRole('button', { name: '編集' })).toBeNull();
  });

  it('(ja) chữ trên nút ngắn, trình đọc màn hình vẫn nghe đủ nghĩa', async () => {
    await openBoard({ lng: 'ja' });
    expect(button('タスクを追加').textContent).toBe('+ タスク');
    expect(screen.getByRole('button', { name: /^自分のタスクを引き受ける（\d+）$/ }).textContent).toMatch(/^引き受ける（\d+）$/);
  });

  it.each([
    ['vi', 'Thêm việc', 'Tiêu đề', 'Lưu', /đã đủ 5\.000 thẻ/],
    ['ja', 'タスクを追加', 'タイトル', '保存', /上限の 5,000 件/],
  ] as const)('(%s) project đã đủ số thẻ → nói rõ trần, chữ đã viết còn nguyên', async (lng, add, title, save, message) => {
    const { engine, user } = await openBoard({ lng });
    engine.handle('board.card.save', () => {
      throw new ApiFailure(apiError('conflict', 'fake', { reason: 'limit_reached' }));
    });
    await user.click(button(add));
    await user.type(field(title), 'Thẻ mới');
    await user.click(button(save));
    expect(await screen.findByText(message)).toBeTruthy();
    expect(field(title).value).toBe('Thẻ mới');
  });
});
