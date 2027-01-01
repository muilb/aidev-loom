// @vitest-environment jsdom
// T-15-39: tab "Ghi nhớ tạm" của màn Memory (F15 R37, R38, R39, R56; AC-15-34, AC-15-38) trong khung thật với engine giả.
import { ApiFailure, apiError, MEMORY_NOTE_HOLDS, type MemoryNote } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, expect, it } from 'vitest';
import { createFakeEngine, type FakeHandlers } from '../src/dev/fake-engine.ts';
import { createFakeMemory } from '../src/screens/memory/fake.ts';
import { createFakeNotes, defaultFakeNotes, fakeNote, fakeNoteId as id, type FakeNotesOptions } from '../src/screens/memory/notes/fake.ts';
import { createFakeProjects, FAKE_PROJECT_IDS } from '../src/screens/projects/fake.ts';
import { createFakeSettings, defaultFakeSettings } from '../src/screens/settings/fake.ts';
import { installDomStubs, renderShellApp } from './shell/helpers.tsx';

beforeAll(installDomStubs);
afterEach(cleanup);

const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const note = (n: number, o: Parameters<typeof fakeNote>[1] = {}) => fakeNote(id(n), { createdAt: 100 - n, ...o, content: { title: `Bài ${n}`, ...o.content } });

async function open(o: FakeNotesOptions = {}, over: FakeHandlers = {}) {
  const base = defaultFakeSettings();
  const settings = createFakeSettings({ ...base, ui: { ...base.ui, lastScreen: 'memory', selectedProjectId: FAKE_PROJECT_IDS.webShop } });
  const fake = createFakeNotes(o);
  const engine = createFakeEngine({ handlers: { ...createFakeProjects().handlers, ...settings.handlers, ...createFakeMemory().handlers, ...fake.handlers, ...over } });
  await renderShellApp('vi', { engine });
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Ghi nhớ tạm' }, { timeout: 5000 }));
  const sent = (name: string) => engine.calls.filter((c) => c.name === name).map((c) => c.input as Record<string, never>);
  const row = (title: string) => screen.findByRole('button', { name: new RegExp(`^${title}`) });
  const pickAll = async (...titles: string[]) => {
    await user.click(await screen.findByRole('button', { name: 'Chọn bài học' }));
    for (const t of titles) await user.click(screen.getByRole('checkbox', { name: `Chọn làm bài học: ${t}` }));
  };
  const preview = async (...titles: string[]) => {
    await pickAll(...titles);
    await user.click(button('Xem trước'));
    await waitFor(() => expect(button('Tạo PR').disabled).toBe(false));
  };
  return { engine, user, fake, sent, row, pickAll, preview, at: (n: number): MemoryNote => fake.notes().find((x) => x.id === id(n)) as MemoryNote };
}

it('R56: lọc theo ba trạng thái; bỏ rồi lấy lại được; nhãn nói giữ bao nhiêu ngày', async () => {
  const t = await open({ notes: [note(1), note(2, { state: 'chosen' })] });
  await t.user.click(await t.row('Bài 1'));
  await t.user.click(button('Bỏ'));
  expect(await screen.findByText(/^Chưa có ghi nhớ tạm nào/)).toBeTruthy();
  await t.user.click(screen.getByRole('radio', { name: 'Đã bỏ' }));
  expect(screen.getByText('Ghi nhớ đã bỏ được giữ 30 ngày, sau đó xoá hẳn.')).toBeTruthy();
  await t.user.click(await t.row('Bài 1'));
  expect(screen.queryByRole('button', { name: 'Sửa' })).toBeNull();
  await t.user.click(button('Lấy lại'));
  await waitFor(() => expect(t.at(1).state).toBe('open'));
  await t.user.click(screen.getByRole('radio', { name: 'Đã thành bài học' }));
  await t.user.click(await t.row('Bài 2'));
  expect(['Sửa', 'Bỏ', 'Lấy lại', 'Chọn bài học'].map((n) => screen.queryByRole('button', { name: n }))).toEqual([null, null, null, null]);
});

it('R56: "Mở session" đưa sang session nguồn; ghi nhớ gõ tay thì không có nút', async () => {
  const t = await open();
  await t.user.click(await t.row('Hỏi lại'));
  expect(screen.queryByRole('button', { name: 'Mở session' })).toBeNull();
  await t.user.click(await t.row('Chạy test'));
  await t.user.click(button('Mở session'));
  await waitFor(() => expect(t.engine.calls.some((c) => c.name === 'session.get' && (c.input as { sessionId: string }).sessionId === defaultFakeNotes()[0]?.source.sessionId)).toBe(true), { timeout: 4_000 }); // màn Sessions nạp khi mở
});

it('R37: mỗi lý do chưa lên trạm là một câu, không hiện mã; đang chờ hay sprint đã đóng lâu thì không mời bấm; project chưa ghép trạm thì không có gì', async () => {
  const notes = MEMORY_NOTE_HOLDS.map((hold, i) => note(i + 10, { hold, content: { title: `Vì ${hold}.` } }));
  const t = await open({ notes: [...notes, note(1), note(2, { onStation: true })] });
  const noButton: string[] = [];
  const lines = new Set<string>();
  for (const hold of MEMORY_NOTE_HOLDS) {
    await t.user.click(await t.row(`Vì ${hold}\\.`));
    const line = document.querySelector('.mm-station') as HTMLElement;
    lines.add(line.querySelector('span')?.textContent ?? '');
    expect(line.textContent).not.toMatch(/_|notes\./);
    if (!within(line).queryByRole('button')) noButton.push(hold);
  }
  expect([lines.size, noButton]).toEqual([10, ['queued', 'station_old', 'too_old']]);
  await t.user.click(await t.row('Bài 1'));
  expect(document.querySelector('.mm-station')).toBeNull();
  await t.user.click(await t.row('Bài 2'));
  expect(screen.getByText('Đã lên trạm, cả nhóm xem được.')).toBeTruthy();
});

it('R38: chọn ghi nhớ đã lên trạm ở Memory → không vào PR, nói chọn ở đâu; ghi nhớ khác vẫn vào; chỉ có nó thì không tạo PR được', async () => {
  const t = await open({ notes: [note(1), note(2, { onStation: true })] });
  const WHERE = 'Đã lên trạm nên chọn ở Bảng việc: lúc đóng sprint, hoặc ở màn Ghi nhớ của sprint đã đóng';
  await t.user.click(button('Chọn bài học'));
  for (const n of [1, 2]) await t.user.click(screen.getByRole('checkbox', { name: new RegExp(`Bài ${n}$`) }));
  await t.user.click(button('Xem trước'));
  expect(within(await screen.findByRole('region', { name: 'Chưa vào PR được (1)' })).getByText(WHERE)).toBeTruthy();
  await waitFor(() => expect(button('Tạo PR').disabled).toBe(false));
  await t.user.click(button('Quay lại'));
  await t.user.click(screen.getByRole('checkbox', { name: /Bài 1$/ }));
  await t.user.click(button('Xem trước'));
  expect((await screen.findAllByText(WHERE)).length).toBeGreaterThan(0);
  expect(button('Tạo PR').disabled).toBe(true);
});

it('R37: "Đưa lên trạm" gửi đúng bản đã đọc rồi chuyển sang chờ gửi; không có sprint đang mở thì nói rõ', async () => {
  let fail = true;
  const t = await open({ notes: [note(1, { hold: 'edited', rev: 3 })] });
  const real = t.fake.handlers['memory.note.toStation'];
  cleanup();
  const again = await open({ notes: [note(1, { hold: 'edited', rev: 3 })] }, { 'memory.note.toStation': (i) => {
    if (fail) throw new ApiFailure(apiError('conflict', 'x', { reason: 'no_open_sprint' }));
    return { note: { ...real(i).note, hold: 'queued' as const } };
  } });
  await again.user.click(await again.row('Bài 1'));
  await again.user.click(button('Đưa lên trạm'));
  expect((await screen.findByRole('alert')).textContent).toBe('Trạm chưa có sprint nào đang mở để nhận ghi nhớ này.');
  fail = false;
  await again.user.click(button('Đưa lên trạm'));
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(again.sent('memory.note.toStation')).toEqual([1, 2].map(() => ({ projectId: FAKE_PROJECT_IDS.webShop, noteId: id(1), rev: 3 })));
});

it('R37: ghi nhớ đã chọn hay đã bỏ không có nút "Đưa lên trạm"; vừa đổi ở nơi khác thì nói ra và đọc lại danh sách', async () => {
  const t = await open({ notes: [note(1, { hold: 'edited' }), note(2, { hold: 'edited' }), note(3, { state: 'chosen', hold: 'edited' }), note(4, { state: 'dropped', hold: 'edited' })] });
  for (const [show, title] of [['Đã thành bài học', 'Bài 3'], ['Đã bỏ', 'Bài 4']] as const) {
    await t.user.click(screen.getByRole('radio', { name: show }));
    await t.user.click(await t.row(title));
    expect(screen.queryByRole('button', { name: 'Đưa lên trạm' })).toBeNull();
  }
  await t.user.click(screen.getByRole('radio', { name: 'Chưa chọn' }));
  for (const [n, to] of [[1, 'chosen'], [2, 'dropped']] as const) {
    await t.user.click(await t.row(`Bài ${n}`));
    expect(screen.queryByRole('alert')).toBeNull();
    t.fake.put({ ...t.at(n), state: to });
    await t.user.click(button('Đưa lên trạm'));
    expect((await screen.findByRole('alert')).textContent).toBe('Ghi nhớ này vừa thành bài học hoặc vừa bị bỏ, nên không đưa lên trạm nữa.');
    await waitFor(() => expect(screen.queryByRole('button', { name: new RegExp(`^Bài ${n}`) })).toBeNull());
    expect(t.at(n).state).toBe(to);
  }
});

it('NFR-09: đổi bước thì con trỏ vào khung của bước vừa mở, không rơi về đầu trang', async () => {
  const t = await open({ notes: [note(1)] });
  expect(document.activeElement).toBe(button('Ghi nhớ tạm')); // vừa mở màn thì để nguyên
  const at = (name: string) => waitFor(() => expect(document.activeElement).toBe(screen.getByRole('group', { name })));
  await t.pickAll();
  await at('Chọn bài học');
  await t.user.click(button('Thôi chọn'));
  await at('Ghi nhớ tạm');
  await t.preview('Bài 1');
  await at('Xem trước bài học');
  await t.user.click(button('Quay lại'));
  await at('Chọn bài học');
  await t.user.click(button('Xem trước'));
  await t.user.click(await screen.findByRole('button', { name: 'Tạo PR sau' }));
  await at('Ghi nhớ tạm');
  await t.preview('Bài 1');
  await t.user.click(button('Tạo PR'));
  await t.user.click(await screen.findByRole('button', { name: 'Xong' }));
  await at('Ghi nhớ tạm');
});

it('R38: chữ đang sửa và lựa chọn còn nguyên khi qua tab kia rồi quay lại', async () => {
  const t = await open({ notes: [note(1), note(2)] });
  await t.pickAll('Bài 2');
  await t.user.click(await t.row('Bài 1'));
  await t.user.click(button('Sửa'));
  await t.user.type(screen.getByLabelText('Vì sao'), ' đang gõ');
  await t.user.click(button('Mục trong kho'));
  await t.user.click(button('Ghi nhớ tạm'));
  expect(screen.getByLabelText<HTMLTextAreaElement>('Vì sao').value).toBe('sao đang gõ');
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /Bài 2/ }).checked).toBe(true);
  await t.user.click(button('Lưu'));
  await waitFor(() => expect(t.at(1).content.why).toBe('sao đang gõ'));
  // Chính mình vừa sửa: không bắt đọc lại.
  await t.user.click(screen.getByRole('checkbox', { name: /Bài 1/ }));
  expect(button('Xem trước').disabled).toBe(false);
});

it('AC-15-34, AC-15-38: bài thiếu ô hay thiếu nguồn được chỉ đúng chỗ, không chặn bài khác; chốt đúng bản đang xem, ghi nhớ kia vẫn ở lại', async () => {
  const t = await open();
  await t.preview('Chạy test theo từng gói', 'Tách màn hình trước khi thêm nút', 'Hỏi lại khi yêu cầu có hai nghĩa');
  const waiting = screen.getByRole('region', { name: 'Chưa vào PR được (2)' });
  expect(waiting.textContent).toContain('Thiếu: Vì sao');
  expect(waiting.textContent).toContain('Cần thêm nguồn');
  await t.user.click(button('Tạo PR'));
  expect((await screen.findByRole('link', { name: /pull\/815/ })).getAttribute('href')).toBe('https://git.example.com/web-shop/pull/815');
  expect(t.sent('memory.lessons.createPr')).toHaveLength(1);
  await t.user.click(button('Xong'));
  expect(await t.row('Tách màn hình')).toBeTruthy();
  await waitFor(() => expect(screen.queryByRole('button', { name: /^Chạy test/ })).toBeNull());
});

it('R39: bỏ dấu một bài thì PR chỉ có bài còn lại, bài kia vẫn hiện để chọn lại; file có ký tự ẩn không đánh dấu sẵn', async () => {
  const t = await open({ notes: [note(1), note(2), note(3, { content: { why: 'x\u202ey' } })] });
  await t.preview('Bài 1', 'Bài 2', 'Bài 3');
  const box = (n: number) => screen.getByRole<HTMLInputElement>('checkbox', { name: `Đưa vào PR: bai-${n}` });
  expect([box(1).checked, box(2).checked, box(3).checked]).toEqual([true, true, false]);
  await t.user.click(box(1));
  await waitFor(() => expect(button('Tạo PR').disabled).toBe(false));
  expect(box(1).checked).toBe(false);
  // Trang mục lục là bản sẽ vào PR: không kể bài đã bỏ dấu.
  await t.user.click(screen.getByRole('button', { name: /^auth-moc/ }));
  const moc = screen.getByRole('heading', { name: '.aidev/memory/auth-moc.md' }).parentElement?.textContent;
  expect(moc).toContain('[[bai-2]]');
  expect(moc).not.toContain('[[bai-1]]');
  await t.user.click(button('Tạo PR'));
  await screen.findByRole('link', { name: /pull\/815/ });
  expect([1, 2, 3].map((n) => t.at(n).state)).toEqual(['open', 'chosen', 'open']);
});

it('R39: đang gõ hoặc tên file sai thì chưa tạo PR được; gõ xong thì dựng lại rồi mới cho', async () => {
  const t = await open({ notes: [note(1)] });
  await t.preview('Bài 1');
  const name = screen.getByLabelText('Tên file');
  await t.user.clear(name);
  await t.user.type(name, 'Có Dấu');
  // Chờ quá lúc dựng lại: bản xem trước đã mới nhất mà ô vẫn sai thì vẫn chưa cho.
  await waitFor(() => expect(screen.queryByText('Đang dựng bản xem trước…')).toBeNull());
  expect(button('Tạo PR').disabled).toBe(true);
  await t.user.clear(name);
  await t.user.type(name, 'ten-moi');
  expect(button('Tạo PR').disabled).toBe(true);
  await waitFor(() => expect(button('Tạo PR').disabled).toBe(false));
  expect(screen.getByText('.aidev/memory/ten-moi.md')).toBeTruthy();
  await t.user.click(button('Tạo PR'));
  await screen.findByRole('link', { name: /pull\/815/ });
  expect(t.sent('memory.lessons.preview').at(-1)).toMatchObject({ lessons: [{ noteId: id(1), edit: { id: 'ten-moi' } }] });
});

it('R39: ghi nhớ đổi sau khi xem → không chốt, nói rõ và dựng lại; "Tạo PR sau" giữ phần sửa cho lần chọn sau', async () => {
  const t = await open({ notes: [note(1)] });
  await t.preview('Bài 1');
  act(() => void t.fake.handlers['memory.note.save']({ projectId: FAKE_PROJECT_IDS.webShop, noteId: id(1), rev: 1, content: { ...t.at(1).content, next: 'chữ khác' } }));
  await t.user.click(button('Tạo PR'));
  expect((await screen.findByRole('alert')).textContent).toMatch(/^Ghi nhớ hoặc kho memory đã đổi/);
  // Phải quay lại đọc bản mới trước.
  expect(button('Tạo PR').disabled).toBe(true);
  await t.user.click(button('Quay lại'));
  await t.user.click(await t.row('Bài 1'));
  await t.user.click(button('Đã đọc lại'));
  await t.user.click(button('Xem trước'));
  const sum = await screen.findByLabelText('Tóm tắt');
  await t.user.clear(sum);
  await t.user.type(sum, 'tóm tắt mới');
  await t.user.click(button('Tạo PR sau'));
  expect(await screen.findByText(/^Đã giữ phần sửa/)).toBeTruthy();
  expect([t.at(1).lesson, t.at(1).state]).toEqual([{ summary: 'tóm tắt mới' }, 'open']);
  await t.preview('Bài 1');
  expect(screen.getByLabelText<HTMLInputElement>('Tóm tắt').value).toBe('tóm tắt mới');
});

it('R39: đẩy hỏng thì nói commit ở branch nào; làm lại bằng đúng lần chốt đó', async () => {
  let pushed = false;
  const t = await open({ notes: [note(1)], pr: () => {
    if (!pushed) throw new ApiFailure(apiError('conflict', 'x', { reason: 'push_failed', details: { branch: 'aidev/an/memory-7' } }));
    return { prUrl: null, compareUrl: 'https://git.example.com/web-shop/pull/new', fallbackReason: 'machine_remote' };
  } });
  await t.preview('Bài 1');
  await t.user.click(button('Tạo PR'));
  expect((await screen.findByText(/^Chưa đẩy được branch/)).textContent).toContain('aidev/an/memory-7');
  pushed = true;
  await t.user.click(button('Tạo PR lại'));
  expect((await screen.findByRole('link', { name: /pull\/new/ })).getAttribute('href')).toBe('https://git.example.com/web-shop/pull/new');
  expect(screen.getByText(/git config --global --list/)).toBeTruthy();
  expect(button('Tạo PR lại')).toBeTruthy(); // đã đẩy branch mà chưa có PR thì vẫn bấm lại được
  const [first, second] = t.sent('memory.lessons.createPr');
  expect(second).toEqual(first);
});

const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);

it('T-15-43: thêm ghi nhớ bằng tay khi chưa có ghi nhớ nào; kèm nguồn thì xem trước được ngay', async () => {
  const t = await open({ notes: [] });
  await t.user.click(button('Thêm ghi nhớ'));
  expect(document.activeElement).toBe(field('Tiêu đề'));
  expect(button('Lưu').disabled).toBe(true);
  await t.user.type(field('Tiêu đề'), ' Đóng kết nối ');
  for (const p of ['Chuyện gì', 'Vì sao', 'Lần sau làm gì']) await t.user.type(field(p), `${p}.`);
  await t.user.type(field('Nguồn'), '../a.md');
  expect([button('Lưu').disabled, screen.queryByText(/^Cần link PR/) !== null]).toEqual([true, true]);
  await t.user.clear(field('Nguồn'));
  await t.user.type(field('Nguồn'), ' docs/db.md ');
  await t.user.click(button('Lưu'));
  expect(await screen.findByRole('article', { name: 'Đóng kết nối' })).toBe(document.activeElement);
  expect(t.sent('memory.note.save')).toEqual([{ projectId: FAKE_PROJECT_IDS.webShop, content: expect.objectContaining({ title: 'Đóng kết nối', outcome: 'success', paths: [] }), lesson: { source: 'docs/db.md' } }]);
  expect(screen.queryByLabelText('Nguồn')).toBeNull();
  expect(screen.getByText('docs/db.md')).toBeTruthy();
  await t.preview('Đóng kết nối');
  expect(field('Nguồn').value).toBe('docs/db.md');
});

it('T-15-43: "Áp dụng cho" mỗi dòng một đường dẫn; đường dẫn sai thì báo ở ô đó, chữ còn nguyên; có đường dẫn thì không phải thêm nguồn', async () => {
  const t = await open({ notes: [] });
  await t.user.click(button('Thêm ghi nhớ'));
  await t.user.type(field('Tiêu đề'), 'Đóng kết nối');
  for (const p of ['Chuyện gì', 'Vì sao', 'Lần sau làm gì']) await t.user.type(field(p), 'x');
  await t.user.type(field('Áp dụng cho'), ' src/db.ts {Enter}{Enter}../ngoai');
  await t.user.click(button('Lưu'));
  expect(await screen.findByText(/^Có đường dẫn không dùng được/)).toBeTruthy();
  expect([screen.queryByRole('alert'), field('Áp dụng cho').value]).toEqual([null, ' src/db.ts \n\n../ngoai']);
  await t.user.clear(field('Áp dụng cho'));
  expect(screen.queryByText(/^Có đường dẫn không dùng được/)).toBeNull();
  await t.user.type(field('Áp dụng cho'), ' src/db.ts {Enter}{Enter}src/auth/**');
  await t.user.click(button('Lưu'));
  await screen.findByRole('article', { name: 'Đóng kết nối' });
  expect(t.sent('memory.note.save').at(-1)).toMatchObject({ content: { paths: ['src/db.ts', 'src/auth/**'] } });
  await t.preview('Đóng kết nối');
  expect(screen.queryByLabelText('Nguồn')).toBeNull();
});

it('T-15-43: engine không nhận nguồn lúc lưu → báo ngay dưới ô "Nguồn", chữ còn nguyên; gõ lại thì hết báo', async () => {
  const t = await open({ notes: [] }, { 'memory.note.save': () => { throw new ApiFailure(apiError('validation_failed', 'x', { fieldErrors: { source: 'bad_source' } })); } });
  await t.user.click(button('Thêm ghi nhớ'));
  await t.user.type(field('Tiêu đề'), 'Một');
  await t.user.type(field('Nguồn'), 'docs/a.md');
  await t.user.click(button('Lưu'));
  await waitFor(() => expect(field('Nguồn').getAttribute('aria-invalid')).toBe('true'));
  expect([screen.queryByRole('alert'), field('Nguồn').value, field('Áp dụng cho').getAttribute('aria-invalid')]).toEqual([null, 'docs/a.md', 'false']);
  await t.user.type(field('Nguồn'), 'x');
  expect(field('Nguồn').getAttribute('aria-invalid')).toBe('false');
});

it('T-15-43: quá 20 đường dẫn thì báo và chưa cho lưu; sửa ghi nhớ đã có thì thấy đúng đường dẫn của nó', async () => {
  const t = await open({ notes: [note(1, { content: { paths: Array.from({ length: 20 }, (_, i) => `src/${i}.ts`) } })] });
  await t.user.click(await t.row('Bài 1'));
  await t.user.click(button('Sửa'));
  expect(field('Áp dụng cho').value.split('\n')).toHaveLength(20);
  await t.user.type(field('Áp dụng cho'), '{Enter}');
  expect(button('Lưu').disabled).toBe(false);
  await t.user.type(field('Áp dụng cho'), 'src/x.ts');
  expect([button('Lưu').disabled, screen.queryByText('Tối đa 20 đường dẫn, mỗi đường dẫn 500 ký tự.') !== null]).toEqual([true, true]);
});

it('T-15-43: không có nguồn vẫn lưu được; Huỷ thì bỏ; mở ghi nhớ khác rồi quay lại vẫn còn chữ', async () => {
  const t = await open({ notes: [note(1)] });
  await t.user.click(button('Thêm ghi nhớ'));
  await t.user.type(field('Tiêu đề'), 'Gõ dở');
  await t.user.click(await t.row('Bài 1'));
  expect(screen.queryByLabelText('Nguồn')).toBeNull();
  await t.user.click(button('Thêm ghi nhớ'));
  expect(field('Tiêu đề').value).toBe('Gõ dở');
  await t.user.click(button('Thêm ghi nhớ')); // đang mở sẵn: con trỏ vẫn vào ô đầu
  expect(document.activeElement).toBe(field('Tiêu đề'));
  await t.user.click(button('Huỷ'));
  expect(document.activeElement).toBe(button('Thêm ghi nhớ')); // NFR-09
  await t.user.keyboard('{Enter}');
  expect([field('Tiêu đề').value, document.activeElement]).toEqual(['', field('Tiêu đề')]);
  await t.user.type(field('Tiêu đề'), 'Không nguồn');
  await t.user.click(button('Lưu'));
  await screen.findByRole('article', { name: 'Không nguồn' });
  expect(t.sent('memory.note.save')[0]).not.toHaveProperty('lesson');
  await t.user.click(screen.getByRole('radio', { name: 'Đã bỏ' }));
  expect(screen.queryByRole('button', { name: 'Thêm ghi nhớ' })).toBeNull();
});

it('T-15-43: lưu hỏng thì chữ và nguồn vẫn còn; gõ tiếp trong lúc thêm thì chữ theo sang ghi nhớ vừa thêm, lưu lại là sửa chứ không thêm cái nữa', async () => {
  const fake = createFakeNotes({ notes: [] });
  const save = fake.handlers['memory.note.save'];
  let go: (ok: boolean) => void = () => undefined;
  const t = await open({}, { ...fake.handlers, 'memory.note.save': (async (i: Parameters<typeof save>[0]) => {
    if (!(await new Promise<boolean>((r) => (go = r)))) throw new ApiFailure(apiError('internal', 'x'));
    return save(i);
  }) as never });
  await t.user.click(button('Thêm ghi nhớ'));
  await t.user.type(field('Tiêu đề'), 'Một');
  await t.user.type(field('Nguồn'), 'docs/a.md');
  await t.user.click(button('Lưu'));
  go(false);
  expect((await screen.findByRole('alert')).textContent).toMatch(/internal/);
  expect([field('Tiêu đề').value, field('Nguồn').value]).toEqual(['Một', 'docs/a.md']);
  await t.user.click(button('Lưu'));
  await t.user.type(field('Tiêu đề'), ' hai');
  go(true);
  await screen.findByRole('article', { name: 'Một' });
  expect(field('Tiêu đề').value).toBe('Một hai');
  expect(document.activeElement).toBe(field('Tiêu đề'));
  await t.user.click(button('Lưu'));
  go(true);
  await screen.findByRole('article', { name: 'Một hai' });
  expect([fake.notes().length, t.sent('memory.note.save').map((i) => 'noteId' in i)]).toEqual([1, [false, false, true]]);
});

it('T-15-43: đang thêm thì sang ghi nhớ khác: lưu xong không kéo người dùng về', async () => {
  const fake = createFakeNotes({ notes: [note(1)] });
  const save = fake.handlers['memory.note.save'];
  let go: () => void = () => undefined;
  const t = await open({}, { ...fake.handlers, 'memory.note.save': (async (i: Parameters<typeof save>[0]) => (await new Promise<void>((r) => (go = r)), save(i))) as never });
  await t.user.click(button('Thêm ghi nhớ'));
  await t.user.type(field('Tiêu đề'), 'Một');
  await t.user.click(button('Lưu'));
  await t.user.click(await t.row('Bài 1'));
  const at = document.activeElement;
  go();
  await t.row('Một');
  expect([screen.queryByRole('article', { name: 'Bài 1' }) !== null, document.activeElement === at]).toEqual([true, true]);
});

it('AC-10-71: trang project đã mở từ trước; bị chặn vì origin ở màn bài học → quay lại tab Tổng quan thấy ngay ô xác nhận, không cần Fetch lại', async () => {
  const projects = createFakeProjects();
  const ask = { kept: { fetch: ['https://github.com/team/web-shop.git'], push: ['https://github.com/team/web-shop.git'] }, now: { fetch: ['https://github.com/team/web-shop.git'], push: ['https://github.com/me/web-shop.git'] } };
  let changed = false;
  const health = projects.handlers['projects.health'];
  const t = await open({ notes: [note(1)], pr: () => {
    changed = true;
    throw new ApiFailure(apiError('conflict', 'x', { reason: 'push_failed', details: { branch: 'aidev/an/memory-7', cause: 'remote_changed' } }));
  } }, { ...projects.handlers, 'projects.health': (i: Parameters<typeof health>[0]) => {
    const out = health(i);
    return changed ? { items: out.items.map((x) => ({ ...x, originToConfirm: ask })) } : out;
  } });
  await t.user.click(screen.getByRole('button', { name: 'Projects' }));
  await screen.findByRole('heading', { level: 1, name: 'Projects' }, { timeout: 5000 });
  const notice = () => screen.queryByRole('region', { name: 'Địa chỉ origin của repo khác địa chỉ project đã ghi nhận' });
  await waitFor(() => expect(t.sent('projects.health').length).toBeGreaterThan(0));
  expect(notice()).toBeNull();
  await t.user.click(screen.getByRole('button', { name: 'Memory' }));
  await t.preview('Bài 1');
  await t.user.click(button('Tạo PR'));
  await screen.findByText(/^Lý do: địa chỉ origin/);
  await t.user.click(screen.getByRole('button', { name: 'Projects' }));
  await waitFor(() => expect(notice()).not.toBeNull());
  expect(t.sent('project.fetch')).toEqual([]);
});

it('AC-10-71: bấm "Tạo PR lại" mà vẫn bị chặn vì origin → đọc lại sức khoẻ project lần nữa', async () => {
  const blocked = () => { throw new ApiFailure(apiError('conflict', 'x', { reason: 'push_failed', details: { branch: 'aidev/an/memory-7', cause: 'remote_changed' } })); };
  const t = await open({ notes: [note(1)], pr: blocked }, createFakeProjects().handlers);
  await t.user.click(screen.getByRole('button', { name: 'Projects' }));
  await screen.findByRole('heading', { level: 1, name: 'Projects' }, { timeout: 5000 });
  await waitFor(() => expect(t.sent('projects.health').length).toBeGreaterThan(0));
  await t.user.click(screen.getByRole('button', { name: 'Memory' }));
  await t.preview('Bài 1');
  const before = t.sent('projects.health').length;
  await t.user.click(button('Tạo PR'));
  await waitFor(() => expect(t.sent('projects.health').length).toBeGreaterThan(before));
  const first = t.sent('projects.health').length;
  await t.user.click(button('Tạo PR lại'));
  await screen.findByRole('alert');
  await waitFor(() => expect(t.sent('projects.health').length).toBeGreaterThan(first));
});

it('AC-10-71, R39: origin khác địa chỉ project đã ghi nhận → nói lý do và cách đi tiếp, cả khi bấm lại vẫn bị chặn; lỗi đẩy khác thì không có câu đó', async () => {
  const blocked = () => { throw new ApiFailure(apiError('conflict', 'x', { reason: 'push_failed', details: { branch: 'aidev/an/memory-7', cause: 'remote_changed' } })); };
  const t = await open({ notes: [note(1)], pr: blocked });
  await t.preview('Bài 1');
  await t.user.click(button('Tạo PR'));
  const why = /^Lý do: địa chỉ origin của repo khác địa chỉ project đã ghi nhận/;
  expect((await screen.findByText(why)).textContent).toContain('xác nhận địa chỉ mới ở trang project');
  await t.user.click(button('Tạo PR lại'));
  expect((await screen.findByRole('alert')).textContent).toMatch(why);
  cleanup();
  const other = await open({ notes: [note(1)], pr: () => { throw new ApiFailure(apiError('conflict', 'x', { reason: 'push_failed', details: { branch: 'aidev/an/memory-7' } })); } });
  await other.preview('Bài 1');
  await other.user.click(button('Tạo PR'));
  await screen.findByText(/^Chưa đẩy được branch/);
  expect(screen.queryByText(why)).toBeNull();
});

const NOTHING = 'Không còn bài học nào để đưa vào PR.';
const building = () => screen.queryAllByText('Đang dựng bản xem trước…').length;

it('R39: bỏ dấu hết thì nói không còn bài học nào, không báo đang dựng; đánh dấu lại thì tạo PR được', async () => {
  let give = () => {};
  const gate = new Promise<void>((done) => (give = done));
  const real = createFakeNotes({ notes: [note(1), note(2)] }).handlers;
  const t = await open({ notes: [note(1), note(2)] }, { 'memory.lessons.preview': async (i) => (await gate, real['memory.lessons.preview'](i)) });
  await t.pickAll('Bài 1', 'Bài 2');
  await t.user.click(button('Xem trước'));
  expect([building(), screen.queryByText(NOTHING)]).toEqual([1, null]); // chưa dựng xong thì chưa nói là không còn
  give();
  await waitFor(() => expect(button('Tạo PR').disabled).toBe(false));
  for (const n of [1, 2]) await t.user.click(screen.getByRole('checkbox', { name: `Đưa vào PR: bai-${n}` }));
  await screen.findByText(NOTHING);
  expect([building(), button('Tạo PR').disabled, screen.getByText('0 file sẽ vào PR') !== null]).toEqual([0, true, true]);
  await t.user.click(screen.getByRole('checkbox', { name: 'Đưa vào PR: bai-2' }));
  await waitFor(() => expect(button('Tạo PR').disabled).toBe(false));
  expect(screen.queryByText(NOTHING)).toBeNull();
});

it('R39: ghi nhớ đang xem bị bỏ hay thành bài học ở nơi khác thì không còn file nào để tạo, và màn nói ra', async () => {
  for (const state of ['dropped', 'chosen'] as const) {
    const t = await open({ notes: [note(1)] }, { 'memory.lessons.createPr': () => {
      t.fake.put({ ...t.at(1), state });
      throw new ApiFailure(apiError('internal', 'x'));
    } });
    await t.preview('Bài 1');
    await t.user.click(button('Tạo PR'));
    await screen.findByText(NOTHING);
    expect([building(), button('Tạo PR').disabled, screen.queryByText(/file sẽ vào PR/i)]).toEqual([0, true, null]);
    expect(screen.getByRole('alert').textContent).toMatch(/^Chưa tạo được PR/);
    cleanup();
  }
});

it('R39: đổi từ "Đánh dấu bỏ" sang "Thêm mục mới" khi còn thiếu ô: file cũ mất, ghi nhớ nằm ở phần chưa vào PR được và đổi lại được', async () => {
  const entry = { action: 'deprecate' as const, id: 'token-refresh' };
  const t = await open({ notes: [note(1, { content: { why: '' }, lesson: { target: entry } })] });
  await t.preview('Bài 1');
  const how = () => screen.getByLabelText<HTMLSelectElement>('Ghi thế nào');
  await waitFor(() => expect(how().disabled).toBe(false));
  await t.user.selectOptions(how(), 'Thêm mục mới');
  await screen.findByText(NOTHING);
  expect([building(), screen.queryByRole('checkbox')]).toEqual([0, null]);
  expect(screen.getByRole('region', { name: 'Chưa vào PR được (1)' }).textContent).toContain('Thiếu: Vì sao');
  await t.user.selectOptions(how(), 'Đánh dấu bỏ mục đã có');
  await waitFor(() => expect(button('Tạo PR').disabled).toBe(false));
});

it('R39: "Tạo PR sau" hỏng giữa chừng thì cái đã lưu không bị coi là người khác sửa; bấm lại thì chỉ lưu nốt phần còn lại', async () => {
  let broken = true;
  const real = createFakeNotes({ notes: [note(1), note(2)] });
  const t = await open({}, { ...real.handlers, 'memory.note.save': (i) => {
    if (broken && 'noteId' in i && i.noteId === id(2)) throw new ApiFailure(apiError('internal', 'x'));
    return real.handlers['memory.note.save'](i);
  } });
  await t.preview('Bài 1', 'Bài 2');
  for (const n of [1, 2]) {
    await t.user.click(screen.getByRole('button', { name: new RegExp(`^bai-${n}`) }));
    await t.user.type(screen.getByLabelText('Tóm tắt'), ' thêm');
  }
  await t.user.click(button('Tạo PR sau'));
  expect((await screen.findByRole('alert')).textContent).toMatch(/internal/);
  expect(screen.queryByText(/^Có ghi nhớ vừa đổi/)).toBeNull();
  await waitFor(() => expect(button('Tạo PR').disabled).toBe(false));
  broken = false;
  await t.user.click(button('Tạo PR sau'));
  await screen.findByText(/^Đã giữ phần sửa/);
  expect(t.sent('memory.note.save').map((i) => i['noteId'])).toEqual([id(1), id(2), id(2)]);
});

it('R39: còn chữ chưa lưu ở ghi nhớ đang xem thì nhắc; ở ghi nhớ không chọn thì không', async () => {
  const t = await open({ notes: [note(1), note(2)] });
  await t.pickAll('Bài 1');
  const type = async (n: number) => {
    await t.user.click(await t.row(`Bài ${n}`));
    await t.user.click(button('Sửa'));
    await t.user.type(screen.getByLabelText('Vì sao'), ' đang gõ');
  };
  const warn = () => screen.queryByText(/^Còn chữ chưa lưu ở 1 ghi nhớ/);
  await type(2);
  await t.user.click(button('Xem trước'));
  await waitFor(() => expect(button('Tạo PR').disabled).toBe(false));
  expect(warn()).toBeNull();
  await t.user.click(button('Quay lại'));
  await type(1);
  await t.user.click(button('Xem trước'));
  await waitFor(() => expect(button('Tạo PR').disabled).toBe(false));
  expect(warn()).toBeTruthy();
});

it('R39: ghi nhớ đổi ở nơi khác lúc đang xem, hay kho đổi trong khi ghi nhớ y nguyên, thì bản xem trước được dựng lại', async () => {
  const t = await open({ notes: [note(1)] }, { 'memory.lessons.createPr': () => {
    throw new ApiFailure(apiError('conflict', 'kho đã đổi', { reason: 'lessons_changed' }));
  } });
  await t.preview('Bài 1');
  const built = () => t.sent('memory.lessons.preview').length;
  const first = built();
  await t.user.click(button('Tạo PR'));
  await waitFor(() => expect(built()).toBeGreaterThan(first));
  const second = built();
  t.fake.put({ ...t.at(1), rev: 2, content: { ...t.at(1).content, next: 'chữ khác' } });
  act(() => t.engine.emit('board', [{ type: 'changed', projectId: FAKE_PROJECT_IDS.webShop, cardId: id(9) }]));
  await waitFor(() => expect(built()).toBeGreaterThan(second), { timeout: 3_000 });
  expect(await screen.findByText(/^Có ghi nhớ vừa đổi/)).toBeTruthy();
});
