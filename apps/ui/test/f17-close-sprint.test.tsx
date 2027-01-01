// @vitest-environment jsdom
// Đóng sprint ba phần (F17 R52, AC-17-65, 66, 67; T-17-102), trong app thật với engine giả. Người dùng máy này là An.
import { ApiFailure, apiError } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, expect, it } from 'vitest';
import { defaultFakeBoard, FAKE_DEVICES, FAKE_MEMBERS, fakeId } from '../src/screens/board/fake-data.ts';
import { fakeStationNote } from '../src/screens/board/fake-notes.ts';
import { closeElsewhere, openBoard, WEB } from './f17-board-helpers.tsx';
import { boardWith } from './f17-plan-helpers.tsx';
import { installDomStubs } from './shell/helpers.tsx';

beforeAll(installDomStubs);
afterEach(cleanup);

const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const box = (title: string) => screen.getByRole<HTMLInputElement>('checkbox', { name: new RegExp(title) });
const S3 = fakeId('S', 3);
const id = (n: number) => fakeId('T', 900 + n);
const note = (n: number, over: Parameters<typeof fakeStationNote>[1] = {}) => fakeStationNote(n, { ...over, content: { paths: ['src/a.ts'], ...over.content } });
/** 1: An muốn giữ. 2: Bình muốn giữ. 3: không ai. 4: có người muốn giữ nhưng đến muộn. */
const four = () => [note(1, { wantedBy: [FAKE_MEMBERS.an] }), note(2, { wantedBy: [FAKE_MEMBERS.binh], content: { outcome: 'failure' } }), note(3), note(4, { wantedBy: [FAKE_MEMBERS.binh], late: true })];
const closedBoard = () => ({ ...defaultFakeBoard(), sprints: defaultFakeBoard().sprints.map((s) => ({ ...s, state: 'closed' as const })) });
type Opened = Awaited<ReturnType<typeof openBoard>>;
const order = ({ engine }: Opened) => engine.calls.map((c) => c.name).filter((n) => ['board.sprint.close', 'board.note.save', 'board.notes.decide', 'memory.lessons.createPr'].includes(n));

async function openClose(notes = four()) {
  const r = await openBoard({ notes: { notes } });
  await screen.findByRole('button', { name: /^Ghi nhớ \(/ });
  await r.user.click(button('Đóng sprint…'));
  return r;
}
async function toPreview(r: Opened) {
  await r.user.click(button('Chọn bài học'));
  await r.user.click(button('Xem trước'));
  await waitFor(() => expect(button('Đóng sprint và tạo PR').disabled).toBe(false));
}
async function openClosed(notes: ReturnType<typeof four>) {
  const r = await openBoard({ board: closedBoard(), notes: { notes, closedAt: 1 } });
  await r.user.click(button('Sprint 3'));
  await r.user.click(await screen.findByRole('button', { name: /^Ghi nhớ/ }));
  return r;
}

it('AC-17-65: ghi nhớ có người "Muốn giữ" được đánh dấu sẵn, cái đến muộn thì không; đóng, chốt rồi mới tạo PR', async () => {
  const r = await openClose();
  await r.user.click(button('Chọn bài học'));
  expect([1, 2, 3, 4].map((n) => box(`Ghi nhớ ${n}`).checked)).toEqual([true, true, false, false]);
  expect(screen.getByText(/Đã chọn 2 · 2 ghi nhớ còn lại bị xoá sau 30 ngày/)).toBeTruthy();
  await r.user.click(box('Ghi nhớ 2'));
  await r.user.click(button('Xem trước'));
  await waitFor(() => expect(button('Đóng sprint và tạo PR').disabled).toBe(false));
  await r.user.click(button('Đóng sprint và tạo PR'));
  expect((await screen.findByRole('link', { name: /pull/ })).getAttribute('href')).toContain('/pull/815');
  expect(screen.getByText('Sprint 3 đã đóng.')).toBeTruthy();
  expect(order(r)).toEqual(['board.sprint.close', 'board.notes.decide', 'memory.lessons.createPr']);
  expect(r.sent('board.notes.decide')).toEqual([{ projectId: WEB, sprintId: S3, chosen: [{ noteId: id(1), rev: 1, merged: [] }], dropped: [2, 3, 4].map((n) => ({ noteId: id(n), rev: 1 })) }]);
  expect(r.fake.stationNotes().map((n) => [n.state, n.decidedBy, n.lessonPrUrl !== null])).toEqual([['chosen', FAKE_MEMBERS.an, true], ...[2, 3, 4].map(() => ['dropped', FAKE_MEMBERS.an, false])]);
});

it('AC-17-65: "Đóng sprint, chọn sau" bấm được ngay ở phần đầu; ghi nhớ còn nguyên và chốt được sau từ "Ghi nhớ"', async () => {
  const r = await openClose();
  await r.user.click(button('Đóng sprint, chọn sau'));
  await waitFor(() => expect(screen.queryByRole('heading', { name: 'Đóng Sprint 3' })).toBeNull());
  expect(order(r)).toEqual(['board.sprint.close']);
  cleanup();
  const later = await openClosed(four());
  await later.user.click(await screen.findByRole('button', { name: 'Chọn bài học' }));
  expect(screen.queryByRole('button', { name: /Thẻ chưa xong/ })).toBeNull();
  await later.user.click(button('Xem trước'));
  await later.user.click(await screen.findByRole('button', { name: 'Chốt, tạo PR sau' }));
  expect(await screen.findByText('2 bài học đã chốt, chưa có PR.')).toBeTruthy();
  expect(order(later)).toEqual(['board.notes.decide']);
});

it('AC-17-66: tạo PR hỏng thì sprint vẫn đóng, bài học vẫn chốt; bấm lại không đóng hay chốt lần hai', async () => {
  const r = await openClose();
  await toPreview(r);
  r.engine.handle('memory.lessons.createPr', () => { throw new ApiFailure(apiError('internal', 'x')); });
  await r.user.click(button('Đóng sprint và tạo PR'));
  expect(await screen.findByRole('alert')).toBeTruthy();
  const again = await screen.findByRole<HTMLButtonElement>('button', { name: 'Tạo PR bài học' });
  await waitFor(() => expect(again.disabled).toBe(false));
  await r.user.click(again);
  await waitFor(() => expect(order(r)).toEqual(['board.sprint.close', 'board.notes.decide', 'memory.lessons.createPr', 'memory.lessons.createPr']));
});

it('AC-10-71, AC-17-66: tạo PR bị chặn vì origin khác địa chỉ đã ghi nhận → màn Đóng sprint nói lý do và cách đi tiếp', async () => {
  const r = await openClose();
  await toPreview(r);
  r.engine.handle('memory.lessons.createPr', () => { throw new ApiFailure(apiError('conflict', 'x', { reason: 'push_failed', details: { branch: 'aidev/an/memory-7', cause: 'remote_changed' } })); });
  await r.user.click(button('Đóng sprint và tạo PR'));
  expect((await screen.findByText(/^Lý do: địa chỉ origin của repo khác địa chỉ project đã ghi nhận/)).textContent).toContain('xác nhận địa chỉ mới ở trang project');
  expect(screen.getByText('Sprint 3 đã đóng.')).toBeTruthy();
});

it('AC-17-66: máy khác tạo PR thay cho phần đã chốt, kèm đúng cái đã gộp; có link rồi thì không còn nút', async () => {
  const by = { decidedBy: FAKE_MEMBERS.binh, decidedAt: 1 };
  const r = await openClosed([note(1, { state: 'chosen', ...by }), note(2, { state: 'chosen', mergedInto: id(1), ...by }), note(3, { state: 'dropped', ...by })]);
  await r.user.click(await screen.findByRole('button', { name: 'Tạo PR bài học' }));
  await waitFor(() => expect(button('Tạo PR bài học').disabled).toBe(false));
  expect(r.sent('memory.lessons.preview').at(-1)).toEqual({ projectId: WEB, sprintId: S3, lessons: [{ noteId: id(1), merged: [id(2)] }] });
  await r.user.click(button('Tạo PR bài học'));
  await r.user.click(await screen.findByRole('button', { name: 'Xong' }));
  expect(await screen.findByText(/PR bài học:/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Tạo PR bài học' })).toBeNull();
  expect(order(r)).toEqual(['memory.lessons.createPr']);
});

it('AC-17-66: máy khác đang tạo PR thì nút khoá và nói rõ; quá hạn giữ thì bấm được', async () => {
  const making = (until: number) => [note(1, { state: 'chosen', decidedBy: FAKE_MEMBERS.binh, decidedAt: 1, making: { deviceId: fakeId('D', 2), until } })];
  await openClosed(making(Date.now() + 60_000));
  expect(await screen.findByText(/Một máy khác đang tạo PR/)).toBeTruthy();
  expect(button('Tạo PR bài học').disabled).toBe(true);
  cleanup();
  await openClosed(making(1));
  expect((await screen.findByRole<HTMLButtonElement>('button', { name: 'Tạo PR bài học' })).disabled).toBe(false);
});

it('AC-17-67: ghi nhớ đã chọn bị sửa ở nơi khác → chưa chốt được tới khi xem bản mới; vẫn đóng sprint được', async () => {
  const r = await openClose();
  await toPreview(r);
  act(() => r.fake.editNoteElsewhere(WEB, id(1), { why: 'Vì Bình sửa' }));
  await waitFor(() => expect(button('Đóng sprint và tạo PR').disabled).toBe(true));
  await r.user.click(button('Đóng sprint, tạo PR sau'));
  expect(await screen.findByText(/Có ghi nhớ vừa đổi ở nơi khác nên chưa chốt/)).toBeTruthy();
  expect(order(r)).toEqual(['board.sprint.close']);
  await waitFor(() => expect(button('Quay lại').disabled).toBe(false));
  await r.user.click(button('Quay lại'));
  await r.user.click(button(/^Ghi nhớ 1/));
  await r.user.click(button('Đã đọc lại'));
  await r.user.click(button('Xem trước'));
  await r.user.click(await screen.findByRole('button', { name: 'Chốt, tạo PR sau' }));
  await waitFor(() => expect(r.sent('board.notes.decide')).toEqual([expect.objectContaining({ chosen: expect.arrayContaining([{ noteId: id(1), rev: 2, merged: [] }]) })]));
});

it('R52: người khác chốt trong lúc đang chọn → thấy ngay, không chốt lần hai, vẫn đóng được sprint', async () => {
  const r = await openClose();
  await r.user.click(button('Chọn bài học'));
  await act(async () => void (await r.fake.handlers['board.notes.decide']({ projectId: WEB, sprintId: S3, chosen: [], dropped: [1, 2, 3, 4].map((n) => ({ noteId: id(n), rev: 1 })) })));
  await waitFor(() => expect(screen.queryByRole('button', { name: /Bài học/ })).toBeNull());
  await r.user.click(button('Đóng và mở sprint sau'));
  await waitFor(() => expect(order(r)).toEqual(['board.sprint.close']));
});

const NEXT = { name: 'Sprint 4', goal: '', startsOn: '2027-01-04', endsOn: '2027-01-15' };
const YIELD = /Người khác vừa chốt/;

it.each([[null], [NEXT]])('R52: máy khác đóng sprint lúc đang chọn (sprint sau: %o) → màn vẫn ở sprint đó và nói đã đóng, lựa chọn còn, chốt được mà không đóng lần hai', async (next) => {
  const r = await openClose();
  await r.user.click(button('Chọn bài học'));
  await r.user.click(box('Ghi nhớ 2'));
  await closeElsewhere(r, next);
  expect(await screen.findByText('Sprint 3 đã được máy khác đóng.')).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Đóng Sprint 3' })).toBeTruthy();
  expect([1, 2, 3, 4].map((n) => box(`Ghi nhớ ${n}`).checked)).toEqual([true, false, false, false]);
  expect(screen.queryByRole('button', { name: 'Đóng sprint, chọn sau' })).toBeNull();
  await r.user.click(button('Xem trước'));
  await r.user.click(await screen.findByRole('button', { name: 'Chốt, tạo PR sau' }));
  await waitFor(() => expect(r.fake.stationNotes()[0]?.state).toBe('chosen'));
  expect(order(r)).toEqual(['board.sprint.close', 'board.notes.decide']); // lần đóng là của máy kia
});

it('R52: máy khác đóng sprint không có ghi nhớ nào → chỉ nói đã đóng, không nói có người chốt bài học', async () => {
  const r = await openBoard();
  await r.user.click(button('Đóng sprint…'));
  await closeElsewhere(r, NEXT);
  expect(await screen.findByText('Sprint 3 đã được máy khác đóng.')).toBeTruthy();
  expect([screen.getByRole('heading', { name: 'Đóng Sprint 3' }) !== null, screen.queryByText(YIELD)]).toEqual([true, null]);
});

it('R39, R52: bỏ dấu hết ở màn xem trước → nói không còn bài học nào, không báo đang dựng; vẫn đóng sprint được', async () => {
  const r = await openClose();
  await toPreview(r);
  for (const n of [1, 2]) await r.user.click(screen.getByRole('checkbox', { name: `Đưa vào PR: ghi-nho-${n}` }));
  expect(await screen.findByText('Không còn bài học nào để đưa vào PR.')).toBeTruthy();
  expect([screen.queryByText('Đang dựng bản xem trước…'), button('Đóng sprint và tạo PR').disabled, button('Đóng sprint, tạo PR sau').disabled]).toEqual([null, true, false]);
});

it('F15 R38, R52: nhờ AI gom nhóm ở màn này gửi cả ghi nhớ trên trạm; nhận rồi hỏi lại vẫn tách ra được chữ cũ trên trạm', async () => {
  const r = await openClose();
  let turn = 0;
  const content = { ...note(1).content, title: 'Bài gộp', what: 'Chuyện gộp' };
  r.engine.handle('memory.lessons.group', ({ agent }) => ({ agent, groups: turn++ === 0 ? [{ noteIds: [id(1), id(3)], content }] : [] }));
  const at = () => r.fake.stationNotes().find((n) => n.id === id(1))?.content;
  const first = at();
  await r.user.click(button('Chọn bài học'));
  const ask = async () => {
    await waitFor(() => expect(button('Nhờ AI gom nhóm').disabled).toBe(false));
    await r.user.click(button('Nhờ AI gom nhóm'));
  };
  await ask();
  await r.user.click(await screen.findByRole('button', { name: 'Xem gợi ý' }));
  expect(screen.getByText(/Tách ra thì chữ cũ trở lại\. Bấm Quay lại bảng, chốt bài học, đóng sprint hoặc đóng app thì không/)).toBeTruthy();
  await r.user.click(button('Nhận'));
  await screen.findByText('Đã nhận');
  expect(at()).toEqual(content);
  await ask();
  await waitFor(() => expect(r.sent('memory.lessons.group')).toHaveLength(2));
  expect(r.sent('memory.lessons.group')[0]).toMatchObject({ sprintId: S3, noteIds: [1, 2, 3, 4].map(id) });
  await r.user.click(await screen.findByRole('button', { name: 'Tách ra' }));
  await waitFor(() => expect(at()).toEqual(first));
  await waitFor(() => expect(box('Ghi nhớ 3').checked).toBe(false));
});

it('NFR-09: đổi phần, tạo PR xong, xem gợi ý: con trỏ vào phần vừa mở; xong thì về nút đã mở màn', async () => {
  const r = await openClose();
  const at = () => document.activeElement;
  const title = () => screen.getByRole('heading', { name: 'Đóng Sprint 3' });
  expect(at()).toBe(title());
  await r.user.click(button('Chọn bài học'));
  expect(at()).toBe(title());
  await r.user.click(button('Xem trước'));
  expect(at()).toBe(title());
  await waitFor(() => expect(button('Đóng sprint và tạo PR').disabled).toBe(false));
  await r.user.click(button('Đóng sprint và tạo PR'));
  await screen.findByRole('link', { name: /pull/ });
  expect(at()?.contains(button('Xong'))).toBe(true);
  expect(at()).not.toBe(document.body);
  await r.user.click(button('Xong'));
  await waitFor(() => expect(at()?.tagName).toBe('BUTTON'));
});

it('R52: trạm từ chối đóng vì thẻ vừa đổi → chưa chốt gì, về lại phần "Thẻ chưa xong" và nói lý do', async () => {
  const r = await openClose();
  await toPreview(r);
  r.engine.handle('board.sprint.close', () => { throw new ApiFailure(apiError('conflict', 'x', { reason: 'sprint_cards' })); });
  await r.user.click(button('Đóng sprint và tạo PR'));
  expect((await screen.findByRole('alert')).textContent).toContain('vừa đổi ở nơi khác');
  expect(await screen.findByRole('list', { name: 'Thẻ chưa xong' })).toBeTruthy();
  expect(order(r)).toEqual(['board.sprint.close']);
});

it('R39: phần sửa ở màn xem trước lưu lên trạm trước khi chốt, và chốt trên đúng bản vừa lưu', async () => {
  const r = await openClose();
  await toPreview(r);
  const name = screen.getByRole('textbox', { name: 'Tên file' });
  await r.user.clear(name);
  await r.user.type(name, 'ten-moi');
  await r.user.click(button('Đóng sprint, tạo PR sau'));
  await waitFor(() => expect(order(r)).toEqual(['board.sprint.close', 'board.note.save', 'board.notes.decide']));
  expect(r.sent('board.note.save')).toEqual([expect.objectContaining({ noteId: id(1), lesson: { id: 'ten-moi' } })]);
  expect(r.sent('board.notes.decide')).toEqual([expect.objectContaining({ chosen: [{ noteId: id(1), rev: 2, merged: [] }, { noteId: id(2), rev: 1, merged: [] }] })]);
});

it('R52: đã chọn mà thiếu ô, hoặc bị bỏ dấu ở màn xem trước, thì để nguyên để chọn sau, không tính là bỏ', async () => {
  const r = await openClose([...four(), note(5, { wantedBy: [FAKE_MEMBERS.an], content: { why: '' } })]);
  await toPreview(r);
  await r.user.click(screen.getByRole('checkbox', { name: 'Đưa vào PR: ghi-nho-2' }));
  await waitFor(() => expect(button('Đóng sprint và tạo PR').disabled).toBe(false));
  await r.user.click(button('Đóng sprint và tạo PR'));
  await r.user.click(await screen.findByRole('button', { name: 'Xong' }));
  expect(r.fake.stationNotes().map((n) => n.state)).toEqual(['chosen', 'open', 'dropped', 'dropped', 'open']);
});

it('R40, R52: từ hộp "Đưa thẻ sang Sẵn sàng" chọn bài học trước; thôi đóng sprint thì phần đã chốt vẫn là bài học', async () => {
  const r = await openBoard({ board: boardWith([[20]], { sprints: defaultFakeBoard().sprints }), notes: { notes: four() }, shown: 'Ghi nhớ (4)' });
  const card = (await r.engine.call('board.get', { projectId: WEB, opened: false })).board?.cards.find((c) => c.card.number === 20)?.card;
  if (!card) throw new Error('thiếu thẻ');
  await r.engine.call('board.plan.save', { projectId: WEB, planRev: 0, plan: { sprint: { name: 'Sprint 4', goal: '', startsOn: '2027-01-04', endsOn: '2027-01-15' }, items: [{ cardId: card.id, rev: card.rev, assigneeId: FAKE_MEMBERS.binh, size: 'M' }] } });
  await r.user.click(button('Lập sprint'));
  const ask = await screen.findByRole('button', { name: 'Đưa 1 thẻ sang "Sẵn sàng"…' });
  await r.user.click(ask);
  await r.user.click(screen.getByRole('radio', { name: 'Đóng Sprint 3 rồi mở Sprint 4' }));
  expect(await screen.findByText(/Sprint này có 4 ghi nhớ/)).toBeTruthy();
  await r.user.click(button('Chọn bài học'));
  await r.user.click(await screen.findByRole('button', { name: 'Xem trước' }));
  await r.user.click(await screen.findByRole('button', { name: 'Chốt, tạo PR sau' }));
  await screen.findByRole('button', { name: 'Đưa 1 thẻ sang "Sẵn sàng"…' });
  await r.user.click(button('Quay lại bảng'));
  await r.user.click(await screen.findByRole('button', { name: 'Ghi nhớ (0)' }));
  expect(await screen.findByText('2 bài học đã chốt, chưa có PR.')).toBeTruthy();
  expect(order(r)).toEqual(['board.notes.decide']);
});

it('sprint không có ghi nhớ thì chỉ có phần thẻ', async () => {
  const r = await openBoard();
  await r.user.click(button('Đóng sprint…'));
  expect(screen.queryByRole('list', { name: 'Các phần' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Đóng sprint, chọn sau' })).toBeNull();
  expect(button('Đóng và mở sprint sau').disabled).toBe(false);
});

it('mất nối: không đóng, không chốt được, nói rõ vì sao', async () => {
  const r = await openClose();
  act(() => r.fake.setStatus({ connection: 'offline' }));
  await waitFor(() => expect(button('Đóng sprint, chọn sau').disabled).toBe(true));
  expect(within(screen.getByRole('region', { name: 'Đóng Sprint 3' })).getByText(/Đang mất kết nối/)).toBeTruthy();
});

it('tiếng Nhật', async () => {
  const { user } = await openBoard({ notes: { notes: four() }, lng: 'ja' });
  await screen.findByRole('button', { name: 'メモ（4）' });
  await user.click(button('スプリントを終了…'));
  expect(button('スプリントを終了し、後で選ぶ')).toBeTruthy();
});

it('R52: máy khác đang tạo PR lúc tạo PR, nhận gợi ý hay tách ra → mỗi chỗ đều nêu đúng máy và người, không hiện mã', async () => {
  const taken = (): never => { throw new ApiFailure(apiError('conflict', 'x', { reason: 'pr_taken', details: { deviceId: FAKE_DEVICES.binhPc } })); };
  const BINH = 'Máy PC-BINH của Bình đang tạo PR từ bài học này. ';
  const said = async (then: string) => expect((await screen.findByRole('alert')).textContent).toBe(BINH + then);
  const [EDIT, MAKE] = ['Chờ xong rồi sửa; nếu đã có PR thì sửa trong PR đó.', 'Chờ máy đó xong; nếu vẫn chưa có PR thì bấm tạo lại.'];
  const r = await openClose();
  await r.user.click(button('Chọn bài học'));
  const content = { ...note(1).content, title: 'Bài gộp', what: 'Chung' };
  r.engine.handle('memory.lessons.group', ({ agent }) => ({ agent, groups: [{ noteIds: [id(1), id(3)], content }] }));
  await waitFor(() => expect(button('Nhờ AI gom nhóm').disabled).toBe(false));
  await r.user.click(button('Nhờ AI gom nhóm'));
  await r.user.click(await screen.findByRole('button', { name: 'Xem gợi ý' }));
  const call = r.engine.call.bind(r.engine);
  let refuse = true;
  r.engine.call = ((...a: Parameters<typeof call>) => (refuse && a[0] === 'board.note.save' ? Promise.resolve().then(taken) : call(...a))) as typeof call;
  await r.user.click(button('Nhận'));
  await said(EDIT);
  refuse = false;
  await r.user.click(button('Nhận'));
  await screen.findByText('Đã nhận');
  refuse = true;
  await r.user.click(button(/^Bài gộp/));
  await r.user.click(button('Tách ra'));
  await said(EDIT);
  refuse = false;

  await r.user.click(button('Xem trước'));
  await waitFor(() => expect(button('Đóng sprint và tạo PR').disabled).toBe(false));
  r.engine.handle('memory.lessons.createPr', taken);
  await r.user.click(button('Đóng sprint và tạo PR'));
  await said(MAKE);
  // Đã có commit nhưng chưa đẩy được; lúc làm lại thì máy khác đã có PR.
  r.engine.handle('memory.lessons.createPr', () => { throw new ApiFailure(apiError('conflict', 'x', { reason: 'push_failed', details: { branch: 'b' } })); });
  await waitFor(() => expect(button('Tạo PR bài học').disabled).toBe(false));
  await r.user.click(button('Tạo PR bài học'));
  const again = await screen.findByRole('button', { name: 'Tạo PR lại' });
  r.engine.handle('memory.lessons.createPr', taken);
  await r.user.click(again);
  await said(MAKE);
  await waitFor(() => expect(button('Tạo PR lại').disabled).toBe(false));
  r.engine.handle('memory.lessons.createPr', () => { throw new ApiFailure(apiError('conflict', 'x', { reason: 'pr_exists', details: { prUrl: 'https://github.com/o/r/pull/1' } })); });
  await r.user.click(button('Tạo PR lại'));
  expect((await screen.findByRole('alert')).textContent).toBe('Bài học này đã có PR. Muốn sửa thì sửa trong PR đó.');
});

it('R52: máy khác đang tạo PR, bấm "Tạo PR bài học" ở máy tiếng Nhật → nói chờ rồi tạo lại, không bảo sửa', async () => {
  const r = await openBoard({ lng: 'ja', board: closedBoard(), notes: { notes: [note(1, { state: 'chosen' })], closedAt: 1 } });
  await r.user.click(button('Sprint 3'));
  await r.user.click(await screen.findByRole('button', { name: /^メモ[ （]/ }));
  await r.user.click(await screen.findByRole('button', { name: '教訓の PR を作成' }));
  await waitFor(() => expect(button('教訓の PR を作成').disabled).toBe(false));
  r.engine.handle('memory.lessons.createPr', () => { throw new ApiFailure(apiError('conflict', 'x', { reason: 'pr_taken', details: { deviceId: FAKE_DEVICES.binhPc } })); });
  await r.user.click(button('教訓の PR を作成'));
  expect((await screen.findByRole('alert')).textContent).toBe('Bình さんの PC「PC-BINH」がこの教訓の PR を作成中です。終わるまでお待ちください。PR ができていなければ、もう一度作成してください。');
});

it('R52: trạm báo bài học chưa chốt lúc tạo PR → ở bước xem trước nói có thứ vừa đổi, dựng lại bản xem trước, không hiện mã', async () => {
  const r = await openClosed([note(1, { state: 'chosen' })]);
  await r.user.click(await screen.findByRole('button', { name: 'Tạo PR bài học' }));
  await waitFor(() => expect(button('Tạo PR bài học').disabled).toBe(false));
  const built = () => r.engine.calls.filter((c) => c.name === 'memory.lessons.preview').length;
  const before = built();
  r.engine.handle('memory.lessons.createPr', () => { throw new ApiFailure(apiError('conflict', 'x', { reason: 'not_decided' })); });
  await r.user.click(button('Tạo PR bài học'));
  expect((await screen.findByRole('alert')).textContent).toBe('Ghi nhớ hoặc kho memory đã đổi từ lúc xem trước. App đã dựng lại, hãy đọc lại rồi tạo PR.');
  await waitFor(() => expect(built()).toBeGreaterThan(before));
});

it.each([['vi', 'Ghi nhớ', 'Chọn bài học', '31/01/2027'], ['ja', 'メモ', '教訓を選ぶ', '2027/01/31']] as const)('R52: sprint đã đóng từ trước (%s) → "Ghi nhớ" và phần chọn bài học nói đúng ngày trạm xoá, không nói lại 30 ngày', async (lng, open, choose, date) => {
  const r = await openBoard({ lng, board: closedBoard(), notes: { notes: four(), closedAt: new Date(2027, 0, 1, 12).getTime() } });
  await r.user.click(button('Sprint 3'));
  await r.user.click(await screen.findByRole('button', { name: new RegExp(`^${open}[ （]`) }));
  expect(await screen.findByText(new RegExp(`(sẽ bị xoá ngày |選ばれなかったメモは )${date}`))).toBeTruthy();
  await r.user.click(await screen.findByRole('button', { name: choose }));
  expect(screen.getByText(new RegExp(`(còn lại bị xoá ngày |件のメモは )${date}`))).toBeTruthy();
  expect(screen.queryByText(/30/)).toBeNull();
});

it.each([
  ['lệnh đóng xong', null, 'Sprint 3 đã đóng.'],
  ['máy khác đóng trước một nhịp nên trạm từ chối', 'station_not_found', 'Sprint 3 đã được máy khác đóng.'],
  ['trạm đã đóng nhưng mất câu trả lời', 'station_offline', 'Sprint 3 đã đóng.'],
])('R8, R52: %s, và tin báo đổi không tới → màn tự đọc lại bảng, nói đúng ai đóng, không còn dòng lỗi', async (_why, reason, said) => {
  const r = await openClose();
  await r.user.click(button('Chọn bài học'));
  const now = await r.engine.call('board.get', { projectId: WEB });
  let closed = false;
  r.engine.handle('board.get', () => (closed && now.board ? { ...now, board: { ...now.board, sprints: closedBoard().sprints } } : now));
  r.engine.handle('board.sprint.close', () => {
    closed = true;
    if (reason) throw new ApiFailure(apiError('conflict', 'x', { reason }));
    return { ok: true };
  });
  await r.user.click(button('Xem trước'));
  await waitFor(() => expect(button('Đóng sprint và tạo PR').disabled).toBe(false));
  await r.user.click(button('Đóng sprint và tạo PR'));
  expect(await screen.findByText(said)).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});
