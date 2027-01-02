// @vitest-environment jsdom
// T-15-38: ba component dùng chung của ghi nhớ tạm (F15 R36, R38, R39, §5; F17 R52), chạy với dữ liệu giả.
import type { MemoryLessonEdit, MemoryNote, MemoryNoteContent } from '@aidev/contracts';
import { ApiFailure, apiError, MEMORY_NOTE_LIMITS } from '@aidev/contracts';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import type { i18n as I18n } from 'i18next';
import { useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { LessonPreview, LessonSummary } from '../src/components/notes/LessonPreview.tsx';
import { choose, draftToFill, mergedNotes, mergeInto, mergeTargets, pickState, review, startPick, startTaken, unmerge, type LessonsPreview, type Pick, type PickNote } from '../src/components/notes/lesson-pick.ts';
import { NoteDetail } from '../src/components/notes/NoteDetail.tsx';
import { NoteList } from '../src/components/notes/NoteList.tsx';
import { useNoteDrafts } from '../src/components/notes/useNoteDrafts.ts';
import { openI18n } from '../src/i18n/i18n.ts';

let i18n: I18n;
beforeAll(async () => { i18n = await openI18n('vi'); });
afterEach(cleanup);

const NONE = { sessionId: null, stepId: null, cardId: null, commit: null, prUrl: null };
const PR = 'https://git.example.com/web-shop/pull/812';
function item(id: string, o: { content?: Partial<MemoryNoteContent>; note?: Partial<MemoryNote> } & Omit<PickNote, 'note'> = {}): PickNote {
  const { content, note, ...rest } = o;
  return {
    ...rest,
    note: {
      id, projectId: 'P', origin: 'agent', state: 'open', rev: 1, edited: false, stop: null, lesson: null, source: { ...NONE, sessionId: 'S' }, onStation: false, createdAt: 1, decidedAt: null, ...note,
      content: { outcome: 'success', title: `Bài ${id}`, what: 'gì', why: 'sao', next: 'sau', paths: [], tags: [], ...content },
    },
  };
}
const file = (name: string, noteIds: string[]) => ({ path: `.aidev/memory/${name}.md`, change: 'added' as const, text: `nội dung ${name}`, noteIds, hidden: false });
const FILES: LessonsPreview = { batchId: 'B', baseSha: 'a'.repeat(40), contentHash: 'b'.repeat(64), files: [file('bai-b', ['b']), file('bai-d', ['d']), file('auth-moc', [])], problems: [{ noteId: 'c', code: 'missing_source' }] };
const show = (ui: React.ReactNode) => render(<I18nextProvider i18n={i18n}>{ui}</I18nextProvider>);
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });

it('AC-15-38: hai nhóm tách riêng, chỉ đúng ô còn thiếu, nhắc nhóm chưa có bài học nào được chọn', () => {
  const notes = [item('a', { content: { why: '' } }), item('b', { content: { outcome: 'failure' } })];
  show(<NoteList notes={notes} openId={null} onOpen={() => undefined} pick={choose(startPick(notes), 'a', true)} onChoose={() => undefined} />);
  const good = screen.getByRole('region', { name: 'Thành công (1)' });
  expect(within(good).getByText('Thiếu: Vì sao')).toBeTruthy();
  expect(within(good).queryByRole('note')).toBeNull();
  expect(within(screen.getByRole('region', { name: 'Thất bại (1)' })).getByRole('note').textContent).toContain('Chưa chọn bài học thất bại nào');
});

it('ghi nhớ engine tự tạo: mã lý do nào cũng thành câu, không hiện mã', () => {
  show(<NoteDetail item={item('a', { content: { title: '', what: '', why: '', next: '' }, note: { origin: 'engine', stop: { stepId: 'check', reason: 'dirty_tree', loops: 2 } } })} />);
  expect(screen.getByText('Lý do: còn thay đổi chưa commit. Đã quay lại bước trước 2 lần.')).toBeTruthy();
});

it('"Lấy từ" hiện số PR; link đọc không ra số thì hiện cả địa chỉ', () => {
  const at = (prUrl: string) => <NoteDetail item={item('a', { note: { source: { ...NONE, prUrl } } })} />;
  const { rerender } = show(at(PR));
  expect(screen.getByRole('link', { name: 'PR #812' }).getAttribute('href')).toBe(PR);
  rerender(<I18nextProvider i18n={i18n}>{at('https://git.example.com/web-shop/pr')}</I18nextProvider>);
  expect(screen.getByRole('link', { name: 'https://git.example.com/web-shop/pr' })).toBeTruthy();
});

it('sửa: lưu hỏng thì chữ đang gõ còn; có bản mới hơn thì phải xem rồi mới lưu được, và gửi đúng số bản đã xem', async () => {
  const user = userEvent.setup();
  const onSave = vi.fn<Save>().mockRejectedValueOnce(new ApiFailure(apiError('conflict', 'x'))).mockResolvedValue(undefined);
  const at = (rev: number, next: string, paths: string[] = []) => <I18nextProvider i18n={i18n}><Edits notes={[item('a', { note: { rev }, content: { next, paths } })]} open="a" onSave={onSave} /></I18nextProvider>;
  const { rerender } = render(at(1, 'sau'));
  await user.click(button('Sửa'));
  expect(screen.getByRole('group', { name: 'Kết quả' })).toBeTruthy();
  expect(screen.queryByLabelText('Nguồn')).toBeNull(); // chỉ có lúc thêm; ghi nhớ đã có thì sửa nguồn ở màn xem trước
  const next = screen.getByLabelText<HTMLTextAreaElement>('Lần sau làm gì');
  await user.type(next, ' của tôi');
  await user.click(button('Lưu'));
  expect(screen.getByRole('alert').textContent).toContain('conflict');
  rerender(at(2, 'chữ người khác', ['src/a.ts', 'docs/**']));
  expect(next.value).toBe('sau của tôi');
  expect(screen.getByText('src/a.ts, docs/**')).toBeTruthy();
  expect(screen.getByText('chữ người khác')).toBeTruthy();
  expect(button('Lưu').disabled).toBe(true);
  await user.click(button('Đã xem, lưu bản của tôi'));
  await user.click(button('Lưu'));
  expect(onSave.mock.calls.map(([id, c, rev]) => [id, c.next, rev])).toEqual([['a', 'sau của tôi', 1], ['a', 'sau của tôi', 2]]);
});

type Save = (id: string, c: MemoryNoteContent, rev: number) => Promise<void>;
let places = 0;
/** Mỗi lần dựng một khoá nháp riêng, để test này không thấy chữ của test kia. */
function useDrafts(save: (id: string, c: MemoryNoteContent, rev: number) => Promise<MemoryNote>) {
  const [key] = useState(() => `test/${places++}`);
  return useNoteDrafts(key, (id, c, sent) => save(id, c, sent.rev));
}
/** Khung chi tiết của ghi nhớ `open`, không đặt `key`: nơi gọi không phải nhớ điều đó. */
function Edits({ notes, open, onSave }: { notes: PickNote[]; open: string; onSave: Save }) {
  const editing = useDrafts(async (id, c, rev) => {
    await onSave(id, c, rev);
    return { ...(notes.find((n) => n.note.id === id) as PickNote).note, content: c, rev: rev + 1 };
  });
  return <NoteDetail item={notes.find((n) => n.note.id === open) as PickNote} editing={editing} />;
}

/** Nơi gọi tối thiểu: giữ lựa chọn và phần sửa khi qua lại giữa danh sách và màn xem trước. */
function Place({ onEdit }: { onEdit?: (id: string, edit: MemoryLessonEdit) => void }) {
  const [notes, setNotes] = useState([item('a', { content: { why: '' } }), item('b'), item('c', { note: { source: NONE } }), item('d'), item('e')]);
  const [pick, setPick] = useState(() => ['a', 'b', 'c', 'd'].reduce((p, id) => choose(p, id, true), startPick(notes)));
  const [view, setView] = useState<'list' | 'preview'>('preview');
  const [open, setOpen] = useState('b');
  const [edits, setEdits] = useState<ReadonlyMap<string, MemoryLessonEdit>>(new Map());
  const [taken, setTaken] = useState<ReadonlySet<string>>(new Set(['b']));
  const editing = useDrafts(async (id, content, rev) => {
    const note = { ...(notes.find((n) => n.note.id === id) as PickNote).note, content, rev: rev + 1, edited: true };
    setNotes(notes.map((n) => (n.note.id === id ? { ...n, note } : n)));
    setPick(review(pick, note));
    return note;
  });
  if (view === 'preview') {
    const p = { preview: FILES, notes, pick, taken, edits };
    return (
      <>
        <LessonPreview {...p} onTake={(id, on) => setTaken(new Set(on ? [...taken, id] : [...taken].filter((x) => x !== id)))} openId={open} onOpen={setOpen} entries={[{ id: 'cu', title: 'Mục cũ' }]} onEdit={(id, e) => { setEdits(new Map(edits).set(id, e)); onEdit?.(id, e); }} onEditNote={(id) => { setOpen(id); editing.onDraft(id, draftToFill((notes.find((n) => n.note.id === id) as PickNote).note, editing.drafts[id])); setView('list'); }} />
        <LessonSummary {...p} />
      </>
    );
  }
  const now = notes.find((n) => n.note.id === open) as PickNote;
  return (
    <>
      <NoteList notes={notes} openId={open} onOpen={setOpen} pick={pick} />
      <NoteDetail item={now} editing={editing} />
      <button type="button" disabled={!pickState(pick, notes).canPreview} onClick={() => setView('preview')}>Xem trước</button>
    </>
  );
}

it('đếm đúng file vào PR, nói rõ còn bao nhiêu ghi nhớ chưa vào và chúng vẫn ở danh sách', async () => {
  const user = userEvent.setup();
  show(<Place />);
  expect(screen.getByRole('region', { name: 'File sẽ vào PR (2)' })).toBeTruthy();
  expect(within(screen.getByRole('region', { name: 'File sẽ vào PR (2)' })).getByText(/không ký và không chạy hook của repo/)).toBeTruthy();
  expect(screen.getByRole('status').textContent).toBe('2 file sẽ vào PR · 2 ghi nhớ chưa vào đượcGhi nhớ chưa vào PR vẫn còn trong danh sách sau khi tạo PR.');
  await user.click(screen.getByRole('checkbox', { name: 'Đưa vào PR: bai-d' }));
  expect(screen.getByRole('region', { name: 'File sẽ vào PR (3)' })).toBeTruthy();
  await user.click(screen.getByRole('checkbox', { name: 'Đưa vào PR: bai-d' }));
  await user.click(screen.getByRole('checkbox', { name: 'Đưa vào PR: bai-b' }));
  expect(screen.getByRole('status').textContent).toMatch(/^0 file sẽ vào PR/);
});

it('AC-15-38: "Sửa ghi nhớ này" mở đúng ghi nhớ, con trỏ ở ô thiếu; sửa xong xem trước lại thì lựa chọn còn nguyên', async () => {
  const user = userEvent.setup();
  show(<Place />);
  await user.click(screen.getByRole('checkbox', { name: 'Đưa vào PR: bai-d' }));
  const waiting = screen.getByRole('region', { name: 'Chưa vào PR được (2)' });
  await user.click(within(waiting).getByRole('button', { name: /^Bài c/ }));
  expect(screen.queryByRole('button', { name: 'Sửa ghi nhớ này' })).toBeNull();
  await user.click(within(waiting).getByRole('button', { name: /^Bài a/ }));
  await user.click(button('Sửa ghi nhớ này'));
  const why = screen.getByLabelText('Vì sao');
  expect(screen.getByLabelText<HTMLInputElement>('Tiêu đề').value).toBe('Bài a');
  expect(document.activeElement).toBe(why);
  await user.type(why, 'vì vội');
  await user.click(button('Lưu'));
  expect(screen.getAllByRole<HTMLInputElement>('checkbox').map((c) => c.checked)).toEqual([true, true, true, true, false]);
  await user.click(button('Xem trước'));
  expect(screen.getByRole('region', { name: 'Chưa vào PR được (1)' })).toBeTruthy();
  expect(screen.getByRole('region', { name: 'File sẽ vào PR (3)' })).toBeTruthy();
});

it('AC-15-42: ghi nhớ không có nguồn có ô "Nguồn", chữ vào `lesson.source`, không thành link; ghi nhớ có nguồn thì không có ô', async () => {
  const user = userEvent.setup();
  const onEdit = vi.fn<(id: string, edit: MemoryLessonEdit) => void>();
  show(<Place onEdit={onEdit} />);
  expect(screen.queryByLabelText('Nguồn')).toBeNull();
  await user.click(button(/^Bài c/));
  const source = screen.getByLabelText('Nguồn');
  await user.type(source, '../x');
  expect(screen.getByText('Cần link PR bắt đầu bằng https, hoặc đường dẫn trong repo.')).toBeTruthy();
  await user.clear(source);
  await user.type(source, PR);
  expect(onEdit).toHaveBeenLastCalledWith('c', { source: PR });
  expect(screen.queryByRole('link')).toBeNull();
});

it('chọn "Cập nhật mục đã có" thì nói rõ nội dung cũ bị thay toàn bộ; cách ghi khác thì không', async () => {
  const user = userEvent.setup();
  const onEdit = vi.fn<(id: string, edit: MemoryLessonEdit) => void>();
  show(<Place onEdit={onEdit} />);
  const how = screen.getByLabelText('Ghi thế nào');
  const hint = 'Nội dung cũ của mục đó sẽ được thay toàn bộ bằng bài học này.';
  expect(screen.queryByText(hint)).toBeNull();
  await user.selectOptions(how, 'update');
  expect(screen.getByText(hint).id).toBe(how.getAttribute('aria-describedby'));
  expect(onEdit).toHaveBeenLastCalledWith('b', { target: { action: 'update', id: 'cu' } });
  const type = screen.getByLabelText<HTMLSelectElement>('Loại');
  expect([type.selectedOptions[0]?.textContent, screen.queryByLabelText('Tên file')]).toEqual(['Giữ loại của mục cũ', null]);
  await user.selectOptions(type, 'domain');
  await user.selectOptions(type, '');
  expect(onEdit).toHaveBeenLastCalledWith('b', { target: { action: 'update', id: 'cu' } });
  await user.selectOptions(how, 'supersede');
  expect(screen.getByLabelText('Tên file')).toBeTruthy();
  expect(screen.queryByText(hint)).toBeNull();
});

it('cập nhật một mục đã đầy: nói bỏ bao nhiêu tag, đường dẫn, nguồn của mục cũ; file trong thư mục con hiện cả thư mục', () => {
  const notes = [item('b'), item('d')];
  const preview: LessonsPreview = { ...FILES, files: [file('auth/luat', ['b']), file('bai-d', ['d'])], problems: [], cuts: [{ noteId: 'b', field: 'tags', count: 1 }, { noteId: 'b', field: 'paths', count: 3 }] };
  const at = (openId: string) => <LessonPreview preview={preview} notes={notes} pick={startPick(notes)} taken={new Set()} onTake={() => undefined} openId={openId} onOpen={() => undefined} onEditNote={() => undefined} edits={new Map()} onEdit={() => undefined} entries={[]} />;
  const { rerender } = show(at('b'));
  const line = 'Mục cũ đã đầy, phần sau đây của mục cũ sẽ bị bỏ: 1 tag, 3 đường dẫn.';
  expect(screen.getByText(line)).toBeTruthy();
  expect(button(/^auth\/luat/).textContent).toContain('bỏ bớt phần cũ');
  expect(button(/^bai-d/).textContent).not.toContain('bỏ bớt phần cũ');
  rerender(<I18nextProvider i18n={i18n}>{at('d')}</I18nextProvider>);
  expect(screen.queryByText(line)).toBeNull();
});

const BAD = 'mật\u202ekhẩu';
const two = (o: Parameters<typeof item>[1] = {}) => [item('a', o), item('b')];
const again = (rerender: (ui: React.ReactNode) => void, ui: React.ReactNode) => rerender(<I18nextProvider i18n={i18n}>{ui}</I18nextProvider>);

it('đang sửa mà mở ghi nhớ khác: chữ đã gõ còn khi quay lại, không lẫn và không lưu nhầm sang ghi nhớ kia', async () => {
  const user = userEvent.setup();
  const onSave = vi.fn<Save>().mockResolvedValue(undefined);
  const at = (open: string) => <Edits notes={two()} open={open} onSave={onSave} />;
  const { rerender } = show(at('a'));
  await user.click(button('Sửa'));
  await user.type(screen.getByLabelText('Vì sao'), ' chữ của a');
  again(rerender, at('b'));
  expect(screen.queryByRole('button', { name: 'Lưu' })).toBeNull();
  await user.click(button('Sửa'));
  expect(screen.getByLabelText<HTMLTextAreaElement>('Vì sao').value).toBe('sao');
  await user.click(button('Lưu'));
  again(rerender, at('a'));
  expect(screen.getByLabelText<HTMLTextAreaElement>('Vì sao').value).toBe('sao chữ của a');
  await user.click(button('Lưu'));
  expect(onSave.mock.calls.map(([id, c]) => [id, c.title, c.why])).toEqual([['b', 'Bài b', 'sao'], ['a', 'Bài a', 'sao chữ của a']]);
});

it('lỗi lưu của ghi nhớ này không hiện ở ghi nhớ khác', async () => {
  const user = userEvent.setup();
  const at = (open: string) => <Edits notes={two()} open={open} onSave={async () => { throw new ApiFailure(apiError('conflict', 'x')); }} />;
  const { rerender } = show(at('b'));
  await user.click(button('Sửa'));
  again(rerender, at('a'));
  await user.click(button('Sửa'));
  await user.click(button('Lưu'));
  expect(screen.getByRole('alert').textContent).toContain('conflict');
  again(rerender, at('b'));
  expect(button('Lưu')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('Huỷ hoặc lưu xong thì con trỏ về nút Sửa; ô quá dài thì báo và chưa cho lưu', async () => {
  const user = userEvent.setup();
  show(<Edits notes={two()} open="a" onSave={async () => undefined} />);
  await user.click(button('Sửa'));
  await user.click(button('Huỷ'));
  expect(document.activeElement).toBe(button('Sửa'));
  await user.click(button('Sửa'));
  const why = screen.getByLabelText<HTMLTextAreaElement>('Vì sao');
  await user.clear(why);
  await user.click(why);
  await user.paste('a'.repeat(MEMORY_NOTE_LIMITS.text + 1));
  expect(screen.getByText('Đang có 501 ký tự, tối đa 500.')).toBeTruthy();
  expect(button('Lưu').disabled).toBe(true);
  await user.type(why, '{Backspace}');
  await user.click(button('Lưu'));
  expect(document.activeElement).toBe(button('Sửa'));
});

/** Màn chọn: danh sách và khung chi tiết cùng một lựa chọn. */
function Choosing({ notes, start, first = 'a' }: { notes: PickNote[]; start: Pick; first?: string }) {
  const [pick, setPick] = useState(start);
  const [open, setOpen] = useState(first);
  const state = pickState(pick, notes);
  return (
    <>
      <NoteList notes={notes} openId={open} onOpen={setOpen} pick={pick} onChoose={(id, on) => setPick(choose(pick, id, on))} />
      <NoteDetail item={notes.find((n) => n.note.id === open) as PickNote} merged={mergedNotes(pick, notes, open)} targets={mergeTargets(pick, notes, open)} pick={pick} onReviewed={(n) => setPick(review(pick, n))} onUnmerge={(id) => setPick(unmerge(pick, id))} onMerge={(to) => { setPick(mergeInto(pick, notes, open, to)); setOpen(to); }} />
      <p>còn {state.left}</p>
      <button type="button" disabled={!state.canPreview}>Xem trước</button>
    </>
  );
}
const rows = () => within(screen.getByRole('region', { name: /^Thành công/ })).getAllByRole('listitem').map((r) => r.textContent);

it('gộp thì cái đã gộp vào khung của cái nhận; bỏ chọn cái nhận thì nó hiện lại và được đếm; tách ra cũng vậy', async () => {
  const user = userEvent.setup();
  const notes = [item('a'), item('b'), item('c')];
  show(<Choosing notes={notes} start={startPick(notes)} first="b" />);
  await user.selectOptions(screen.getByRole('combobox', { name: 'Gộp vào ghi nhớ khác…' }), 'a');
  expect(rows()).toEqual(['Bài aGộp 1', 'Bài c']);
  const inside = screen.getByRole('heading', { name: 'Đã gộp vào đây' }).parentElement as HTMLElement;
  expect(within(inside).getByText('Bài b')).toBeTruthy();
  expect(screen.getByText('còn 1')).toBeTruthy();
  await user.click(screen.getByRole('checkbox', { name: 'Chọn làm bài học: Bài a' }));
  expect(rows()).toEqual(['Bài a', 'Bài b', 'Bài c']);
  expect(screen.getByText('còn 3')).toBeTruthy();
  expect(screen.queryByText('Đã gộp vào đây')).toBeNull();
  await user.click(screen.getByRole('checkbox', { name: 'Chọn làm bài học: Bài a' }));
  await user.click(button('Tách ra'));
  expect(rows()).toEqual(['Bài a', 'Bài b', 'Bài c']);
});

it('F17 R52: ghi nhớ vừa đổi, kể cả cái đã gộp, có nhãn ở dòng và nút "Đã đọc lại"; bấm rồi mới xem trước được', async () => {
  const user = userEvent.setup();
  const before = two();
  const start = mergeInto(startPick(before), before, 'b', 'a');
  show(<Choosing notes={[item('a'), item('b', { note: { rev: 2 } })]} start={start} />);
  expect(rows()).toEqual(['Bài aGộp 1Vừa đổi']);
  expect(button('Xem trước').disabled).toBe(true);
  const inside = screen.getByRole('heading', { name: 'Đã gộp vào đây' }).parentElement as HTMLElement;
  expect(within(inside).getByText(/Có người vừa sửa ghi nhớ này/)).toBeTruthy();
  await user.click(within(inside).getByRole('button', { name: 'Đã đọc lại' }));
  expect(rows()).toEqual(['Bài aGộp 1']);
  expect(button('Xem trước').disabled).toBe(false);
  cleanup();
  show(<Choosing notes={two({ note: { rev: 2 } })} start={choose(startPick(before), 'a', true)} />);
  expect(rows()).toEqual(['Bài aVừa đổi', 'Bài b']);
  await user.click(button('Đã đọc lại'));
  expect(button('Xem trước').disabled).toBe(false);
});

it('quá 100 bài học, hoặc gộp quá 20 ghi nhớ: nói rõ và chưa cho xem trước', () => {
  const many = Array.from({ length: 101 }, (_, i) => item(`n${i}`));
  show(<Choosing notes={many} first="n0" start={many.reduce((p, n) => choose(p, n.note.id, true), startPick(many))} />);
  expect(screen.getByText('Đang chọn 101 bài học, tối đa 100. Bỏ bớt thì mới xem trước được.')).toBeTruthy();
  expect(button('Xem trước').disabled).toBe(true);
  cleanup();
  const some = many.slice(0, 22);
  show(<Choosing notes={some} first="n0" start={some.slice(1).reduce((p, n) => mergeInto(p, some, n.note.id, 'n0'), startPick(some))} />);
  expect(rows()).toEqual(['Bài n0Gộp 21, tối đa 20']);
  expect(button('Xem trước').disabled).toBe(true);
});

it('"Lấy từ" khi nơi gọi chưa đưa nguồn: theo ai đã tạo ghi nhớ', () => {
  const at = (origin: MemoryNote['origin']) => <NoteDetail item={item('a', { note: { origin } })} />;
  const { rerender } = show(at('agent'));
  expect(screen.getByText('Agent ghi trong session')).toBeTruthy();
  again(rerender, at('user'));
  expect(screen.getByText('Người dùng tự thêm')).toBeTruthy();
  again(rerender, at('engine'));
  expect(screen.getByText('App tự ghi khi session dừng')).toBeTruthy();
});

it('ký tự ẩn trong chữ của ghi nhớ hiện thành dấu, ở danh sách và khung chi tiết', () => {
  const notes = [item('a', { content: { title: BAD, what: BAD, tags: [BAD], paths: [BAD] }, from: [BAD] })];
  const { container } = show(<><NoteList notes={notes} openId="a" onOpen={() => undefined} /><NoteDetail item={notes[0] as PickNote} /></>);
  expect(container.textContent).not.toContain('\u202e');
  expect(container.textContent?.match(/U\+202E/g)?.length).toBe(6);
});

/** Màn xem trước một mình, với bản xem trước cho sẵn. */
function Previewing({ preview, notes, entries = [], first, onEdit, onTake, onEditNote = () => undefined }: { preview: LessonsPreview; notes: PickNote[]; entries?: { id: string; title: string }[]; first: string; onEdit?: (e: MemoryLessonEdit) => void; onTake?: (id: string, on: boolean) => void; onEditNote?: (id: string) => void }) {
  const [open, setOpen] = useState(first);
  const [edits, setEdits] = useState<ReadonlyMap<string, MemoryLessonEdit>>(new Map());
  return <LessonPreview preview={preview} notes={notes} pick={notes.reduce((p, n) => choose(p, n.note.id, true), startPick(notes))} taken={startTaken(preview)} onTake={(id, on) => onTake?.(id, on)} openId={open} onOpen={setOpen} onEditNote={onEditNote} edits={edits} onEdit={(id, e) => { setEdits(new Map(edits).set(id, e)); onEdit?.(e); }} entries={entries} />;
}

it('R39: thay thế một mục thì có hai file, mỗi file mở đúng nội dung của nó, chỉ một dòng sáng và một ô đánh dấu', async () => {
  const user = userEvent.setup();
  const onTake = vi.fn();
  const old = { ...file('a-cu', ['b']), change: 'modified' as const };
  show(<Previewing preview={{ ...FILES, files: [old, file('bai-b', ['b'])], problems: [] }} notes={[item('b')]} first="b" onTake={onTake} />);
  const lit = () => screen.getAllByRole('button').filter((b) => b.getAttribute('aria-current') === 'true').map((b) => b.textContent);
  expect([lit(), screen.queryByText('nội dung bai-b') !== null]).toEqual([['bai-bmới'], true]);
  await user.click(button(/^a-cu/));
  expect([lit(), screen.queryByText('nội dung a-cu') !== null, screen.queryByText('nội dung bai-b')]).toEqual([['a-cusửa'], true, null]);
  await user.click(screen.getByRole('checkbox'));
  expect(onTake.mock.calls).toEqual([['b', false]]);
});

it('file có ký tự ẩn: có nhãn, không đánh dấu sẵn, hiện dấu ở nội dung, tên file và đường dẫn, sửa được ở ghi nhớ; tiêu đề mục đã có cũng vậy', async () => {
  const user = userEvent.setup();
  const onEditNote = vi.fn();
  const bad = { ...file(BAD, ['b']), text: `x${BAD}`, hidden: true };
  const { container } = show(<Previewing preview={{ ...FILES, files: [bad, file('bai-d', ['d'])], problems: [] }} notes={[item('b'), item('d')]} entries={[{ id: 'cu', title: BAD }]} first="b" onEditNote={onEditNote} />);
  expect(screen.getAllByRole<HTMLInputElement>('checkbox').map((c) => c.checked)).toEqual([false, true]);
  expect(screen.getByText('có ký tự ẩn')).toBeTruthy();
  await user.selectOptions(screen.getByLabelText('Ghi thế nào'), 'update');
  expect(container.textContent).not.toContain('\u202e');
  expect(screen.getByLabelText('Mục đã có').textContent).toContain('U+202E');
  expect(screen.getByRole('checkbox', { name: /U\+202E/ })).toBeTruthy();
  await user.click(button('Sửa ghi nhớ này'));
  expect(onEditNote).toHaveBeenCalledWith('b');
});

it('"Đánh dấu bỏ" nói rõ bài học không được ghi và ẩn các ô không có tác dụng; tên file sai không theo sang cách ghi khác', async () => {
  const user = userEvent.setup();
  const onEdit = vi.fn();
  show(<Previewing preview={FILES} notes={[item('b')]} entries={[{ id: 'cu', title: 'Mục cũ' }]} first="b" onEdit={onEdit} />);
  const how = screen.getByLabelText('Ghi thế nào');
  await user.type(screen.getByLabelText('Tên file'), ' SAI');
  await user.selectOptions(how, 'update');
  expect(onEdit).toHaveBeenLastCalledWith({ target: { action: 'update', id: 'cu' } });
  await user.selectOptions(how, 'deprecate');
  expect(screen.getByText('Chỉ đánh dấu bỏ mục đó. Bài học này không được ghi vào kho.').id).toBe(screen.getByLabelText('Ghi thế nào').getAttribute('aria-describedby'));
  expect(['Loại', 'Tóm tắt', 'Tên file'].map((l) => screen.queryByLabelText(l))).toEqual([null, null, null]);
});

it('T-15-39: bấm Lưu rồi gõ tiếp khi chưa lưu xong thì không mất chữ; lần lưu sau gửi đúng bản vừa lưu', async () => {
  const user = userEvent.setup();
  let done: () => void = () => undefined;
  const onSave = vi.fn<Save>(() => new Promise((ok) => { done = ok; }));
  const { rerender } = show(<Edits notes={two()} open="a" onSave={onSave} />);
  await user.click(button('Sửa'));
  const why = screen.getByLabelText<HTMLTextAreaElement>('Vì sao');
  await user.type(why, ' một');
  await user.click(button('Lưu'));
  await user.type(why, ' hai');
  // Engine đã lưu và danh sách đọc lại trước khi lệnh trả về: bản mới đó là của chính mình, không phải của người khác.
  again(rerender, <Edits notes={[item('a', { note: { rev: 2 }, content: { why: 'sao một' } }), item('b')]} open="a" onSave={onSave} />);
  expect(screen.queryByRole('button', { name: 'Đã xem, lưu bản của tôi' })).toBeNull();
  await act(async () => done());
  expect(screen.getByLabelText<HTMLTextAreaElement>('Vì sao').value).toBe('sao một hai');
  await user.click(button('Lưu'));
  await act(async () => done());
  expect(onSave.mock.calls.map(([, c, rev]) => [c.why, rev])).toEqual([['sao một', 1], ['sao một hai', 2]]);
  expect(screen.queryByLabelText('Vì sao')).toBeNull();
});

it('T-15-39, NFR-09: bấm Sửa thì con trỏ vào ô đầu; bấm "Đã đọc lại", "Tách ra" thì con trỏ ở khung chi tiết', async () => {
  const user = userEvent.setup();
  show(<Edits notes={two()} open="a" onSave={async () => undefined} />);
  await user.click(button('Sửa'));
  expect(document.activeElement).toBe(screen.getByLabelText('Tiêu đề'));
  cleanup();
  const before = two();
  show(<Choosing notes={two({ note: { rev: 2 } })} start={mergeInto(startPick(before), before, 'b', 'a')} />);
  const detail = screen.getByRole('article');
  for (const name of ['Đã đọc lại', 'Tách ra']) {
    await user.click(button(name));
    expect([name, document.activeElement]).toEqual([name, detail]);
    button('Xem trước').focus();
  }
});

it('T-15-39: chữ giống khoá trong ghi nhớ bị che, ở danh sách và khung chi tiết (INV-12)', () => {
  const key = `ghp_${'A1b2C3d4'.repeat(5)}`;
  const notes = [item('a', { content: { title: `t ${key}`, what: `w ${key}`, why: key, next: key, tags: [key], paths: [key] }, from: [key] })];
  const { container } = show(<><NoteList notes={notes} openId="a" onOpen={() => undefined} /><NoteDetail item={notes[0] as PickNote} /></>);
  expect(container.innerHTML).not.toContain(key);
  expect(container.textContent).toContain('t ');
});
