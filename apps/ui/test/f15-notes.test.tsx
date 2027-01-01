// @vitest-environment jsdom
// T-15-38: ba component dùng chung của ghi nhớ tạm (F15 R36, R38, R39, §5; F17 R52), chạy với dữ liệu giả.
import type { MemoryLessonEdit, MemoryNote, MemoryNoteContent } from '@aidev/contracts';
import { ApiFailure, apiError } from '@aidev/contracts';
import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import type { i18n as I18n } from 'i18next';
import { useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { LessonPreview, LessonSummary } from '../src/components/notes/LessonPreview.tsx';
import { choose, pickState, review, startPick, type LessonsPreview, type PickNote } from '../src/components/notes/lesson-pick.ts';
import { NoteDetail } from '../src/components/notes/NoteDetail.tsx';
import { NoteList } from '../src/components/notes/NoteList.tsx';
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
  const onSave = vi.fn<(c: MemoryNoteContent, rev: number) => Promise<void>>().mockRejectedValueOnce(new ApiFailure(apiError('conflict', 'x'))).mockResolvedValue(undefined);
  const at = (rev: number, next: string) => <I18nextProvider i18n={i18n}><NoteDetail item={item('a', { note: { rev }, content: { next } })} onSave={onSave} /></I18nextProvider>;
  const { rerender } = render(at(1, 'sau'));
  await user.click(button('Sửa'));
  expect(screen.getByRole('group', { name: 'Kết quả' })).toBeTruthy();
  const next = screen.getByLabelText<HTMLTextAreaElement>('Lần sau làm gì');
  await user.type(next, ' của tôi');
  await user.click(button('Lưu'));
  expect(screen.getByRole('alert').textContent).toContain('conflict');
  rerender(at(2, 'chữ người khác'));
  expect(next.value).toBe('sau của tôi');
  expect(screen.getByText('chữ người khác')).toBeTruthy();
  expect(button('Lưu').disabled).toBe(true);
  await user.click(button('Đã xem, lưu bản của tôi'));
  await user.click(button('Lưu'));
  expect(onSave.mock.calls.map(([c, rev]) => [c.next, rev])).toEqual([['sau của tôi', 1], ['sau của tôi', 2]]);
});

/** Nơi gọi tối thiểu: giữ lựa chọn và phần sửa khi qua lại giữa danh sách và màn xem trước. */
function Place({ onEdit }: { onEdit?: (id: string, edit: MemoryLessonEdit) => void }) {
  const [notes, setNotes] = useState([item('a', { content: { why: '' } }), item('b'), item('c', { note: { source: NONE } }), item('d'), item('e')]);
  const [pick, setPick] = useState(() => ['a', 'b', 'c', 'd'].reduce((p, id) => choose(p, id, true), startPick(notes)));
  const [view, setView] = useState<'list' | 'edit' | 'preview'>('preview');
  const [open, setOpen] = useState('b');
  const [edits, setEdits] = useState<ReadonlyMap<string, MemoryLessonEdit>>(new Map());
  const [taken, setTaken] = useState<ReadonlySet<string>>(new Set(['b']));
  if (view === 'preview') {
    const p = { preview: FILES, notes, pick, taken };
    return (
      <>
        <LessonPreview {...p} onTake={(id, on) => setTaken(new Set(on ? [...taken, id] : [...taken].filter((x) => x !== id)))} openId={open} onOpen={setOpen} entries={[{ id: 'cu', title: 'Mục cũ' }]} edits={edits} onEdit={(id, e) => { setEdits(new Map(edits).set(id, e)); onEdit?.(id, e); }} onEditNote={(id) => { setOpen(id); setView('edit'); }} />
        <LessonSummary {...p} />
      </>
    );
  }
  const now = notes.find((n) => n.note.id === open) as PickNote;
  const save = async (content: MemoryNoteContent) => {
    const note = { ...now.note, content, rev: now.note.rev + 1, edited: true };
    setNotes(notes.map((n) => (n === now ? { ...n, note } : n)));
    setPick(review(pick, note));
  };
  return (
    <>
      <NoteList notes={notes} openId={open} onOpen={setOpen} pick={pick} />
      <NoteDetail key={open} item={now} startEditing={view === 'edit'} onSave={save} />
      <button type="button" disabled={!pickState(pick, notes).canPreview} onClick={() => setView('preview')}>Xem trước</button>
    </>
  );
}

it('đếm đúng file vào PR, nói rõ còn bao nhiêu ghi nhớ chưa vào và chúng vẫn ở danh sách', async () => {
  const user = userEvent.setup();
  show(<Place />);
  expect(screen.getByRole('region', { name: 'File sẽ vào PR (2)' })).toBeTruthy();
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
