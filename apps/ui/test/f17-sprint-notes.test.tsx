// @vitest-environment jsdom
// "Ghi nhớ (n)" của sprint (F17 R50–R52, AC-17-67; T-17-101), trong app thật với engine giả. Người dùng máy này là An.
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, expect, it } from 'vitest';
import { FAKE_MEMBERS, fakeId } from '../src/screens/board/fake-data.ts';
import { fakeStationNote } from '../src/screens/board/fake-notes.ts';
import type { FakeNotes } from '../src/screens/board/fake-store.ts';
import { openBoard, WEB } from './f17-board-helpers.tsx';
import { installDomStubs } from './shell/helpers.tsx';

beforeAll(installDomStubs);
afterEach(cleanup);

const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const field = (name: string) => screen.getByRole<HTMLInputElement>('textbox', { name });
const one = (over: Parameters<typeof fakeStationNote>[1] = {}) => fakeStationNote(1, { cardId: fakeId('C', 11), wantedBy: [FAKE_MEMBERS.binh], content: { title: 'Sửa ở server trước' }, ...over });

async function openNotes(notes: FakeNotes = { notes: [one()] }, name: string | RegExp = /^Ghi nhớ \(/, lng: 'vi' | 'ja' = 'vi') {
  const r = await openBoard({ notes, lng });
  await r.user.click(await screen.findByRole('button', { name }));
  return r;
}

it('R51: "Ghi nhớ (n)" đếm ghi nhớ chưa chốt của sprint đang xem; đổi sprint thì đổi theo', async () => {
  const { user } = await openBoard({ notes: { notes: [one(), fakeStationNote(2), fakeStationNote(3, { state: 'chosen', decidedAt: 1, decidedBy: FAKE_MEMBERS.an }), fakeStationNote(4, { sprintId: fakeId('S', 2) })] } });
  expect(await screen.findByRole('button', { name: 'Ghi nhớ (2)' })).toBeTruthy();
  await user.click(button('Sprint 2'));
  expect(await screen.findByRole('button', { name: 'Ghi nhớ (1)' })).toBeTruthy();
});

it('R51: thêm, sửa, "Muốn giữ" rồi bỏ; thấy ai muốn giữ và ai đã sửa; quay lại bảng thì con trỏ ở nút', async () => {
  const { user, sent } = await openNotes();
  await user.click(button(/Sửa ở server trước/));
  const detail = within(screen.getByRole('article', { name: 'Sửa ở server trước' }));
  expect(detail.getByText('WS-11 Màn tìm kiếm')).toBeTruthy();
  expect(detail.getByText('Bình')).toBeTruthy();
  await user.click(button('Muốn giữ'));
  await user.click(await screen.findByRole('button', { name: 'Bỏ "Muốn giữ"' }));
  await screen.findByRole('button', { name: 'Muốn giữ' });
  expect(sent('board.note.want').map((i) => (i as { want: boolean }).want)).toEqual([true, false]);

  await user.click(button('Sửa'));
  await user.clear(field('Tiêu đề'));
  await user.type(field('Tiêu đề'), 'Tiêu đề mới');
  await user.click(button('Lưu'));
  await screen.findByRole('article', { name: 'Tiêu đề mới' });
  expect(sent('board.note.save')).toEqual([expect.objectContaining({ projectId: WEB, expectedRev: 1, content: expect.objectContaining({ title: 'Tiêu đề mới', what: 'Chuyện' }) })]);
  await user.click(screen.getByText('Lịch sử'));
  expect(await screen.findByText(/sửa ghi nhớ/)).toBeTruthy();

  await user.click(button('Thêm ghi nhớ'));
  await user.type(field('Tiêu đề'), 'Tự thêm');
  await user.click(button('Lưu'));
  await screen.findByRole('article', { name: 'Tự thêm' });
  await user.click(button('Quay lại bảng'));
  await waitFor(() => expect(document.activeElement).toBe(button('Ghi nhớ (2)')));
});

it('AC-17-67, R52: hai người cùng sửa → bản mới hiện cạnh chữ đang gõ, chưa xem thì chưa lưu được; lưu lại thì dựa trên bản mới', async () => {
  const { user, sent, fake } = await openNotes();
  await user.click(button(/Sửa ở server trước/));
  await user.click(button('Sửa'));
  await user.type(field('Vì sao'), ' của tôi');
  act(() => fake.editNoteElsewhere(WEB, fakeId('T', 901), { why: 'Vì Bình sửa' }));
  await screen.findByText(/Có bản mới hơn/);
  expect([field('Vì sao').value, button('Lưu').disabled]).toEqual(['Vì của tôi', true]);
  expect(screen.getByText('Vì Bình sửa')).toBeTruthy();
  await user.click(button('Đã xem, lưu bản của tôi'));
  await user.click(button('Lưu'));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Lưu' })).toBeNull());
  expect(sent('board.note.save')).toEqual([expect.objectContaining({ expectedRev: 2, content: expect.objectContaining({ why: 'Vì của tôi' }) })]);
});

it('R52: trạm từ chối bản cũ → chữ đang gõ còn, kể cả khi quay lại bảng rồi mở lại', async () => {
  const { user, engine } = await openNotes();
  await user.click(button(/Sửa ở server trước/));
  await user.click(button('Sửa'));
  await user.type(field('Vì sao'), ' của tôi');
  engine.handle('board.note.save', () => { throw new Error('hỏng'); });
  await user.click(button('Lưu'));
  await screen.findByText(/Chữ đang gõ vẫn còn/);
  await user.click(button('Quay lại bảng'));
  await user.click(button('Ghi nhớ (1)'));
  await user.click(button(/Sửa ở server trước/));
  expect(field('Vì sao').value).toBe('Vì của tôi');
});

it('R50: trạm cũ thì nói cần cập nhật và không thêm được; sprint đã đóng, hết chỗ thì nói rõ', async () => {
  await openNotes({ old: true }, 'Ghi nhớ');
  expect(await screen.findByText(/Trạm cần cập nhật/)).toBeTruthy();
  expect(button('Thêm ghi nhớ').disabled).toBe(true);
  cleanup();
  await openNotes({ notes: [one({ late: true })], refused: 4, closedAt: 1 });
  expect(screen.getByText(/không nhận 4 ghi nhớ/)).toBeTruthy();
  expect(screen.getByText(/sau 30 ngày/)).toBeTruthy();
  expect(screen.getByText('Đến muộn')).toBeTruthy();
});

it('mất nối: vẫn đọc được bản đã tải, không sửa và không thêm được', async () => {
  const { user, fake } = await openNotes();
  await user.click(button(/Sửa ở server trước/));
  act(() => fake.setStatus({ connection: 'offline' }));
  await waitFor(() => expect(button('Thêm ghi nhớ').disabled).toBe(true));
  expect(screen.queryByRole('button', { name: 'Sửa' })).toBeNull();
  expect(button('Muốn giữ').disabled).toBe(true);
});

it('tiếng Nhật', async () => {
  await openNotes({ notes: [one()] }, 'メモ（1）', 'ja');
  expect(screen.getByRole('heading', { name: 'Sprint 3 のメモ' })).toBeTruthy();
});
