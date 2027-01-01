// @vitest-environment jsdom
// "Ghi nhớ (n)" của sprint (F17 R50–R52, AC-17-67; T-17-101), trong app thật với engine giả. Người dùng máy này là An.
import { ApiFailure, apiError } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { FAKE_DEVICES, FAKE_MEMBERS, fakeId } from '../src/screens/board/fake-data.ts';
import { fakeStationNote } from '../src/screens/board/fake-notes.ts';
import type { FakeNotes } from '../src/screens/board/fake-store.ts';
import { closeElsewhere, openBoard, WEB } from './f17-board-helpers.tsx';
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

/** Trạm trả lời lệnh `name` chậm: chạy lệnh giả như thường nhưng chỉ trả kết quả khi gọi hàm trả về. */
function slow(engine: Awaited<ReturnType<typeof openNotes>>['engine'], name: 'board.note.add' | 'board.note.save') {
  const real = engine.call.bind(engine);
  let go: () => void = () => {};
  const wait = new Promise<void>((done) => (go = done));
  vi.spyOn(engine, 'call').mockImplementation((async (...args: Parameters<typeof real>) => {
    const out = await real(...args);
    if (args[0] === name) await wait;
    return out;
  }) as typeof real);
  return () => act(async () => { go(); await wait; });
}

it('R52: bấm Lưu rồi gõ tiếp → chữ gõ tiếp còn, lưu lần nữa thì dựa trên bản vừa lưu', async () => {
  const { user, sent, engine } = await openNotes();
  await user.click(button(/Sửa ở server trước/));
  await user.click(button('Sửa'));
  await user.type(field('Vì sao'), ' một');
  const answer = slow(engine, 'board.note.save');
  await user.click(button('Lưu'));
  await user.type(field('Vì sao'), ' hai');
  await answer();
  await waitFor(() => expect(button('Lưu').disabled).toBe(false));
  expect(field('Vì sao').value).toBe('Vì một hai');
  expect(screen.queryByText(/Có bản mới hơn/)).toBeNull();
  await user.click(button('Lưu'));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Lưu' })).toBeNull());
  expect(sent('board.note.save').map((i) => i as { expectedRev: number; content: { why: string } }).map((i) => [i.expectedRev, i.content.why])).toEqual([[1, 'Vì một'], [2, 'Vì một hai']]);
});

it('R52: ô "Thêm ghi nhớ", bấm Lưu rồi gõ tiếp → chữ gõ tiếp sang ghi nhớ vừa thêm, lưu lần nữa là sửa chứ không thêm cái thứ hai', async () => {
  const { user, sent, engine } = await openNotes();
  await user.click(button('Thêm ghi nhớ'));
  await user.type(field('Tiêu đề'), 'Tự thêm');
  const answer = slow(engine, 'board.note.add');
  await user.click(button('Lưu'));
  await user.type(field('Tiêu đề'), ' rồi gõ tiếp');
  await answer();
  await screen.findByRole('article', { name: 'Tự thêm' });
  expect(field('Tiêu đề').value).toBe('Tự thêm rồi gõ tiếp');
  await waitFor(() => expect(document.activeElement).toBe(field('Tiêu đề')));
  await user.click(button('Lưu'));
  await screen.findByRole('article', { name: 'Tự thêm rồi gõ tiếp' });
  expect([sent('board.note.add').length, sent('board.note.save')]).toEqual([1, [expect.objectContaining({ expectedRev: 1, content: expect.objectContaining({ title: 'Tự thêm rồi gõ tiếp' }) })]]);
  await user.click(button('Thêm ghi nhớ'));
  expect(field('Tiêu đề').value).toBe('');
});

it('R50: trạm cũ thì nói cần cập nhật và không thêm được; sprint đã đóng, hết chỗ thì nói rõ', async () => {
  await openNotes({ old: true }, 'Ghi nhớ');
  expect(await screen.findByText(/Trạm cần cập nhật/)).toBeTruthy();
  expect(button('Thêm ghi nhớ').disabled).toBe(true);
  cleanup();
  await openNotes({ notes: [one({ late: true })], refused: 4, closedAt: 1 });
  expect(screen.getByText(/không nhận 4 ghi nhớ/)).toBeTruthy();
  expect(screen.getByText(/sẽ bị xoá ngày/)).toBeTruthy();
  expect(screen.getByText('Đến muộn')).toBeTruthy();
});

it.each([[null], [{ name: 'Sprint 4', goal: '', startsOn: '2027-01-04', endsOn: '2027-01-15' }]])('R51: người khác đóng sprint lúc đang gõ (sprint sau: %o) → màn vẫn ở sprint đó, chữ còn, quay lại được', async (next) => {
  const r = await openNotes();
  await r.user.click(button(/Sửa ở server trước/));
  await r.user.click(button('Sửa'));
  await r.user.type(field('Vì sao'), ' của tôi');
  await closeElsewhere(r, next);
  expect(screen.getByRole('heading', { name: 'Ghi nhớ của Sprint 3' })).toBeTruthy();
  expect(field('Vì sao').value).toBe('Vì của tôi');
  await r.user.click(button('Lưu'));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Lưu' })).toBeNull());
  await r.user.click(button('Quay lại bảng'));
  await waitFor(() => expect(document.activeElement).toBe(button(next ? /^Ghi nhớ/ : 'Lập sprint')));
});

it('đang ở màn Ghi nhớ mà chọn sprint khác ở cột trái → sang sprint đó; chữ đang thêm của mỗi sprint để riêng', async () => {
  const { user } = await openNotes();
  await user.click(button('Thêm ghi nhớ'));
  await user.type(field('Tiêu đề'), 'Của sprint 3');
  await user.click(button('Sprint 2'));
  expect(await screen.findByRole('heading', { name: 'Ghi nhớ của Sprint 2' })).toBeTruthy();
  expect(screen.queryByRole('textbox', { name: 'Tiêu đề' })).toBeNull();
  await user.click(await waitFor(() => (expect(button('Thêm ghi nhớ').disabled).toBe(false), button('Thêm ghi nhớ'))));
  expect(field('Tiêu đề').value).toBe('');
  await user.click(button(/^Sprint 3/));
  expect((await screen.findByRole<HTMLInputElement>('textbox', { name: 'Tiêu đề' })).value).toBe('Của sprint 3');
});

it.each([['Sửa', 'Vì sao'], ['Thêm ghi nhớ', 'Tiêu đề']])('mất nối lúc ô "%s" đang mở → ô và chữ còn, khoá Lưu, nói vì sao; nối lại thì lưu được', async (open, name) => {
  const { user, fake } = await openNotes();
  await user.click(button(/Sửa ở server trước/));
  await user.click(button(open));
  await user.type(field(name), ' của tôi');
  act(() => fake.setStatus({ connection: 'offline' }));
  await screen.findByText('Đang mất kết nối, chưa lưu được.');
  expect([field(name).value.endsWith(' của tôi'), button('Lưu').disabled]).toEqual([true, true]);
  act(() => fake.setStatus({ connection: 'online' }));
  await waitFor(() => expect(button('Lưu').disabled).toBe(false));
  expect(screen.queryByText('Đang mất kết nối, chưa lưu được.')).toBeNull();
});

it('R51: ghi nhớ đã chốt thì không sửa và không "Muốn giữ" được; vừa bị chốt lúc đang gõ thì chữ còn và nói lý do', async () => {
  const { user, fake } = await openNotes({ notes: [one(), fakeStationNote(2, { state: 'chosen', decidedAt: 1, decidedBy: FAKE_MEMBERS.an })] });
  await user.click(button(/Ghi nhớ 2/));
  expect([screen.queryByRole('button', { name: 'Sửa' }), button('Muốn giữ').disabled]).toEqual([null, true]);
  await user.click(button(/Sửa ở server trước/));
  await user.click(button('Sửa'));
  await user.type(field('Vì sao'), ' của tôi');
  act(() => fake.decideNoteElsewhere(WEB, fakeId('T', 901)));
  await screen.findByText(/vừa được chốt nên không lưu được/);
  expect([field('Vì sao').value, button('Lưu').disabled]).toEqual(['Vì của tôi', true]);
  await user.click(button('Huỷ'));
  expect(screen.queryByRole('button', { name: 'Sửa' })).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('article', { name: 'Sửa ở server trước' }));
});

it('NFR-09: "Thêm ghi nhớ" → con trỏ vào ô Tiêu đề; Huỷ → về nút; lưu xong → vào ghi nhớ vừa thêm', async () => {
  const { user } = await openNotes();
  await user.click(button('Thêm ghi nhớ'));
  expect(document.activeElement).toBe(field('Tiêu đề'));
  await user.click(button('Huỷ'));
  expect(document.activeElement).toBe(button('Thêm ghi nhớ'));
  await user.keyboard('{Enter}');
  await user.keyboard('Tự thêm{Enter}');
  const added = await screen.findByRole('article', { name: 'Tự thêm' });
  await waitFor(() => expect(document.activeElement).toBe(added));
});

it('R51, F15 R36: đường dẫn ra ngoài repo → báo ở ô "Áp dụng cho", chưa gửi lên trạm, chữ còn nguyên', async () => {
  const { user } = await openNotes({ notes: [one()] });
  await user.click(button(/Sửa ở server trước/));
  await user.click(button('Sửa'));
  await user.type(field('Áp dụng cho'), '../ngoai');
  await user.click(button('Lưu'));
  expect(await screen.findByText(/^Có đường dẫn không dùng được/)).toBeTruthy();
  expect(field('Áp dụng cho').value).toContain('../ngoai');
  await user.click(button('Huỷ'));
  expect(screen.queryByText(/ngoai/)).toBeNull();
});

it('lỗi "Muốn giữ" chỉ hiện ở đúng ghi nhớ gửi hỏng', async () => {
  const { user, engine } = await openNotes({ notes: [one(), fakeStationNote(2)] });
  engine.handle('board.note.want', () => { throw new Error('hỏng'); });
  await user.click(button(/Sửa ở server trước/));
  await user.click(button('Muốn giữ'));
  await screen.findByText(/Chưa gửi được/);
  await user.click(button(/Ghi nhớ 2/));
  expect(screen.queryByText(/Chưa gửi được/)).toBeNull();
});

it.each([[true], [false]])('R52: tin báo đổi không tới thì sau khi lưu (nhận: %s) vẫn đọc lại trạm', async (ok) => {
  const { user, engine } = await openNotes();
  await user.click(button(/Sửa ở server trước/));
  await user.click(button('Sửa'));
  await user.type(field('Vì sao'), ' của tôi');
  const next = one({ rev: 2, content: { title: 'Sửa ở server trước', why: 'Bản trên trạm' } });
  engine.handle('board.note.save', () => {
    engine.handle('board.notes', () => ({ sprint: { notes: [next], refused: 0, closedAt: null } }));
    if (!ok) throw new Error('note_changed');
    return { note: next };
  });
  await user.click(button('Lưu'));
  await screen.findByText('Bản trên trạm');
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

const refuse = (reason: string, details?: Record<string, string>) => () => { throw new ApiFailure(apiError('conflict', 'x', { reason, ...(details && { details }) })); };
const BINH_MAKES = { deviceId: FAKE_DEVICES.binhPc };
it.each<[string, Record<string, string> | undefined, RegExp, RegExp]>([
  ['pr_taken', BINH_MAKES, /^Máy PC-BINH của Bình đang tạo PR từ bài học này\. Chờ xong rồi sửa/, /^Bình さんの PC「PC-BINH」がこの教訓の PR を作成中です。終わってから編集/],
  ['pr_taken', { deviceId: 'da-roi-nhom' }, /^Một máy trong nhóm đang tạo PR/, /^チームの PC がこの教訓/],
  ['pr_taken', undefined, /^Một máy trong nhóm đang tạo PR/, /^チームの PC がこの教訓/],
  ['pr_taken', { prUrl: 'https://github.com/o/r/pull/1' }, /^Bài học này đã có PR/, /^この教訓にはすでに PR/],
  ['pr_exists', undefined, /^Bài học này đã có PR/, /^この教訓にはすでに PR/],
  ['note_changed', undefined, /^Ghi nhớ này vừa đổi ở nơi khác/, /^このメモは別の場所で変更/],
  ['already_decided', undefined, /^Ghi nhớ này vừa được chốt\.$/, /^このメモはすでに確定/],
  ['limit_reached', undefined, /đã đủ 500 ghi nhớ/, /上限の 500 件/],
  ['too_old', undefined, /đóng quá 30 ngày/, /30 日を過ぎた/],
  ['station_not_found', undefined, /không còn trên trạm/, /ステーションにありません/],
  ['station_reply', undefined, /^App và trạm có thể khác bản\. Cập nhật cả hai/, /バージョンが違う/],
  ['station_old', undefined, /^Trạm cần cập nhật/, /更新が必要/],
  ['station_offline', undefined, /^Không liên lạc được với trạm/, /接続できません/],
])('R50, R52: trạm từ chối lưu vì %s (%o) → nói đúng chuyện bằng VI và JA, chữ đang gõ còn', async (reason, details, vi, ja) => {
  for (const [lng, open, edit, save, why, said] of [['vi', /^Ghi nhớ \(/, 'Sửa', 'Lưu', 'Vì sao', vi], ['ja', /^メモ（/, '編集', '保存', 'なぜか', ja]] as const) {
    const { user, engine } = await openNotes(undefined, open, lng);
    await user.click(button(/Sửa ở server trước/));
    await user.click(button(edit));
    await user.type(field(why), '!');
    engine.handle('board.note.save', refuse(reason, details));
    await user.click(button(save));
    expect((await screen.findByRole('alert')).textContent).toMatch(said);
    expect(field(why).value).toBe('Vì!');
    cleanup();
  }
});

it('R51: "Muốn giữ" bị từ chối → nói đúng lý do; lỗi không phải của trạm thì hiện mã', async () => {
  const { user, engine } = await openNotes();
  await user.click(button(/Sửa ở server trước/));
  engine.handle('board.note.want', refuse('already_decided'));
  await user.click(button('Muốn giữ'));
  expect((await screen.findByRole('alert')).textContent).toBe('Ghi nhớ này vừa được chốt.');
  engine.handle('board.note.want', () => { throw new ApiFailure(apiError('internal', 'x')); });
  await user.click(button('Muốn giữ'));
  await screen.findByText('Chưa gửi được (internal).');
});
