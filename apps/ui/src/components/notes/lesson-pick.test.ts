// T-15-38: luật chọn bài học (F15 R38, R39, F17 R52; AC-15-38).
import type { MemoryNote } from '@aidev/contracts';
import { expect, it } from 'vitest';
import {
  afterSave, bytesLeft, charsLeft, choose, filesInPr, fixInNote, fileRows, justChanged, LESSON_FRAME_BYTES, looksLikeSource, mergedNotes, mergeInto, restorePick, mergeTargets, missingParts, needsSource, notReady, openRow, pickState, preselected, prNumber, review,
  sendableEdit, startPick, startTaken, unmerge, withLeftOut, withTarget, type LessonsPreview, type PickNote,
} from './lesson-pick.ts';

const NO_SOURCE = { sessionId: null, stepId: null, cardId: null, commit: null, prUrl: null };
function item(id: string, o: { outcome?: 'success' | 'failure'; content?: Partial<MemoryNote['content']>; note?: Partial<MemoryNote>; wanted?: string[]; late?: boolean } = {}): PickNote {
  const note: MemoryNote = {
    id, projectId: 'P', origin: 'agent', state: 'open', rev: 1, edited: false, stop: null, lesson: null, source: { ...NO_SOURCE, sessionId: 'S' }, onStation: false, createdAt: 1, decidedAt: null, ...o.note,
    content: { outcome: o.outcome ?? 'success', title: id, what: 'a', why: 'b', next: 'c', paths: [], tags: [], ...o.content },
  };
  return { note, ...(o.wanted ? { wanted: o.wanted } : {}), ...(o.late ? { late: true } : {}) };
}
const stop: MemoryNote['stop'] = { stepId: 'test', reason: 'step_failed', loops: 1 };

it('đánh dấu sẵn: có người muốn giữ; đến muộn hay đã chốt thì không', () => {
  expect([item('a', { wanted: ['An'] }), item('b'), item('c', { wanted: ['An'], late: true }), item('d', { wanted: ['An'], note: { state: 'chosen' } })].map(preselected)).toEqual([true, false, false, false]);
});

it('AC-15-38: ghi nhớ thiếu "vì sao" vẫn chọn được, chỉ đúng chỗ thiếu, không vào bản xem trước và không chặn bài học khác', () => {
  const notes = [item('a', { content: { why: '  ' } }), item('b')];
  const s = pickState(choose(choose(startPick(notes), 'a', true), 'b', true), notes);
  expect(missingParts((notes[0] as PickNote).note)).toEqual(['why']);
  expect(s).toMatchObject({ chosen: 2, left: 0, incomplete: ['a'], lessons: [{ noteId: 'b' }], canPreview: true });
});

it('AC-15-38: chỉ chọn bài học thành công → nhắc chưa có bài học thất bại, không chặn', () => {
  const notes = [item('a'), item('b', { outcome: 'failure' })];
  expect(pickState(choose(startPick(notes), 'a', true), notes)).toMatchObject({ none: ['failure'], canPreview: true, left: 1 });
  expect(pickState(startPick(notes), notes)).toMatchObject({ none: ['success', 'failure'], canPreview: false });
});

it('ghi nhớ của engine chưa ai sửa: "chuyện gì" do app viết từ mã nên không tính là thiếu; đã sửa thì tính', () => {
  const blank = { what: '', why: '', next: '' };
  expect(missingParts(item('a', { note: { origin: 'engine', stop }, content: blank }).note)).toEqual(['why', 'next']);
  expect(missingParts(item('a', { note: { origin: 'engine', stop, edited: true }, content: blank }).note)).toEqual(['what', 'why', 'next']);
});

it('ghi nhớ đã chọn hoặc đã gộp mà vừa đổi → chưa xem trước được; đọc lại thì được; ghi nhớ không chọn đổi thì không sao', () => {
  const before = [item('a'), item('b'), item('c')];
  const pick = mergeInto(choose(startPick(before), 'a', true), before, 'b', 'a');
  const edited = (id: string) => before.map((n) => (n.note.id === id ? { note: { ...n.note, rev: 2 } } : n));
  expect(pickState(pick, edited('c'))).toMatchObject({ changed: [], canPreview: true });
  const now = edited('b');
  expect(pickState(pick, now)).toMatchObject({ changed: ['b'], canPreview: false });
  const b = (now[1] as PickNote).note;
  expect(justChanged(pick, b)).toBe(true);
  expect(pickState(review(pick, b), now)).toMatchObject({ changed: [], canPreview: true });
  expect(justChanged(startPick([]), b)).toBe(false);
});

const within = (p: Parameters<typeof mergedNotes>[0], notes: PickNote[], id: string) => mergedNotes(p, notes, id).map((n) => n.note.id);

it('gộp: cái nhận được chọn và nhận luôn những cái đã gộp trước; tách ra thì hết', () => {
  const notes = [item('a'), item('b'), item('c')];
  const one = mergeInto(choose(startPick(notes), 'b', true), notes, 'a', 'b');
  const two = mergeInto(one, notes, 'b', 'c');
  expect([within(two, notes, 'c'), [...two.chosen]]).toEqual([['a', 'b'], ['c']]);
  expect(pickState(two, notes)).toMatchObject({ chosen: 1, left: 0, lessons: [{ noteId: 'c', merged: ['a', 'b'] }] });
  expect(mergeTargets(two, notes, 'c')).toEqual([]);
  expect(mergeInto(two, notes, 'c', 'c')).toBe(two);
  expect(within(unmerge(two, 'a'), notes, 'c')).toEqual(['b']);
});

it('cái nhận bị bỏ chọn hay đã có người chốt: cái đã gộp được tính lại là chưa dùng, vừa đổi cũng không chặn', () => {
  const notes = [item('a'), item('b', { note: { rev: 2 } }), item('c')];
  const pick = choose(mergeInto(startPick([item('a'), item('b'), item('c')]), notes, 'b', 'a'), 'c', true);
  expect(pickState(pick, notes)).toMatchObject({ left: 0, changed: ['b'] });
  const off = choose(pick, 'a', false);
  expect(pickState(off, notes)).toMatchObject({ left: 2, changed: [], canPreview: true });
  expect(pickState(pick, [item('a', { note: { state: 'dropped' } }), ...notes.slice(1)])).toMatchObject({ left: 1, changed: [], canPreview: true });
  expect(within(choose(off, 'a', true), notes, 'a')).toEqual(['b']);
  // Chọn riêng `b` rồi chọn lại `a`: `b` không đi hai lần. Gộp ngược `a` vào `b` cũng không thành vòng.
  expect(pickState(choose(choose(off, 'b', true), 'a', true), notes).lessons).toEqual([{ noteId: 'a' }, { noteId: 'b' }, { noteId: 'c' }]);
  expect(pickState(mergeInto(off, notes, 'a', 'b'), notes).lessons).toEqual([{ noteId: 'b', merged: ['a'] }, { noteId: 'c' }]);
});

it('trần một lần gửi: 100 bài học, mỗi bài 20 ghi nhớ gộp', () => {
  const notes = Array.from({ length: 101 }, (_, i) => item(`n${i}`));
  const take = (n: number) => notes.slice(0, n).reduce((p, x) => choose(p, x.note.id, true), startPick(notes));
  expect([pickState(take(100), notes).canPreview, pickState(take(101), notes).canPreview, pickState(take(101), notes).over.lessons]).toEqual([true, false, true]);
  const merge = (n: number) => notes.slice(1, n + 1).reduce((p, x) => mergeInto(p, notes, x.note.id, 'n0'), startPick(notes));
  expect([pickState(merge(20), notes).canPreview, pickState(merge(21), notes)]).toMatchObject([true, { canPreview: false, over: { lessons: false, merged: ['n0'] } }]);
});

it('ghi nhớ đã chốt không tính vào lần chọn này; phần đã sửa ở màn xem trước được gửi kèm', () => {
  const notes = [item('a', { note: { state: 'dropped' } }), item('b', { note: { lesson: { id: 'mot-bai' } } })];
  expect(pickState(choose(choose(startPick(notes), 'a', true), 'b', true), notes)).toMatchObject({ chosen: 1, left: 0, lessons: [{ noteId: 'b', edit: { id: 'mot-bai' } }] });
});

it('số byte còn lại tính theo byte, không theo ký tự', () => {
  expect(bytesLeft({ what: '', why: '', next: '' })).toBe(2048 - LESSON_FRAME_BYTES);
  expect(bytesLeft({ what: 'あ'.repeat(500), why: 'a', next: '' })).toBe(2048 - LESSON_FRAME_BYTES - 1501);
  expect(bytesLeft({ what: 'あ'.repeat(500), why: 'あ'.repeat(500), next: '' })).toBeLessThan(0);
});

it('chỉ ghi nhớ không có session, commit, PR và đường dẫn mới cần thêm nguồn; thẻ chưa phải là nguồn', () => {
  const by = (source: Partial<typeof NO_SOURCE> | object, paths: string[] = []) => needsSource(item('a', { note: { source: { ...NO_SOURCE, ...source } }, content: { paths } }).note);
  expect([by({}), by({ cardId: 'C' }), by({}, ['docs/a.md']), by({ sessionId: 'S' }), by({ commit: 'a'.repeat(40) }), by({ prUrl: 'https://x.example/pull/1' })]).toEqual([true, true, false, false, false, false]);
});

it.each([
  ['https://git.example.com/o/r/pull/812', true],
  [' https://git.example.com/o/r/-/merge_requests/7#note ', true],
  ['docs/auth.md', true],
  ['docs\\auth.md', true],
  ['docs/', true],
  ['https://git.example.com/o/r', false],
  ['http://git.example.com/o/r/pull/1', false],
  ['https://u:p@git.example.com/o/r/pull/1', false],
  ['javascript:alert(1)', false],
  ['../ngoai/a.md', false],
  ['/etc/a.md', false],
  ['C:\\a.md', false],
  ['docs//a.md', false],
  ['docs/\u202ea.md', false],
  ['   ', false],
])('nguồn người dùng gõ %j → %j', (text, want) => {
  expect(looksLikeSource(text)).toBe(want);
});

it('số của PR đọc từ link; link không có số thì không đoán', () => {
  expect(['https://git.example.com/o/r/pull/812', 'https://git.example.com/o/r/-/merge_requests/7#note', 'https://git.example.com/o/r', 'https://git.example.com/o/r?x=/9'].map(prNumber)).toEqual(['812', '7', null, null]);
});

it('ký tự còn lại: không hứa quá trần từng ô, tiếng Nhật ít hơn tiếng Việt, quá trần byte thì âm', () => {
  const c = (what: string, why = '', next = '') => ({ what, why, next });
  expect(charsLeft(c(''), 'ja')).toBe(616);
  expect(charsLeft(c(''), 'vi')).toBeGreaterThan(charsLeft(c(''), 'ja'));
  expect(charsLeft(c('a'.repeat(400)), 'vi')).toBe(1100);
  expect(charsLeft(c('あ'.repeat(500), 'あ'.repeat(116)), 'vi')).toBe(0);
  expect(charsLeft(c('あ'.repeat(500), 'あ'.repeat(117)), 'vi')).toBe(-1);
});

it('phần sửa gửi lên: ô xoá trống thì bỏ để app gợi ý lại; ô sai khuôn thì chưa gửi', () => {
  expect(sendableEdit({ id: ' ', source: ' docs/auth.md ', type: 'howto' })).toEqual({ type: 'howto', source: 'docs/auth.md' });
  expect(sendableEdit({ source: '' })).toEqual({});
  expect([sendableEdit({ id: 'Có Dấu' }), sendableEdit({ summary: ' ' }), sendableEdit({ source: '../a.md' })]).toEqual([null, null, null]);
});

const preview = (o: Partial<LessonsPreview>): LessonsPreview => ({ batchId: null, baseSha: 'a'.repeat(40), contentHash: null, files: [], problems: [], ...o });
const lessonFile = (name: string, noteIds: string[]) => ({ path: `.aidev/memory/${name}.md`, change: 'added' as const, text: '', noteIds, hidden: false });

it('AC-15-38, AC-15-42: chỗ chưa vào PR gồm ô còn thiếu và điều engine báo; ghi nhớ không chọn thì không kể', () => {
  const notes = [item('a', { content: { why: '' } }), item('b'), item('c'), item('d', { content: { why: '' } })];
  const pick = ['a', 'b', 'c'].reduce((p, id) => choose(p, id, true), startPick(notes));
  const rows = notReady(pick, notes, preview({ problems: [{ noteId: 'a', code: 'missing_why' }, { noteId: 'b', code: 'missing_source' }] }));
  expect(rows).toEqual([{ noteId: 'a', codes: ['missing_why'] }, { noteId: 'b', codes: ['missing_source'] }]);
  expect(rows.map((r) => fixInNote(r.codes))).toEqual([true, false]);
});

it('chỉ đếm file thật sự vào PR; không còn bài học nào thì trang mục lục cũng không vào', () => {
  const p = preview({ files: [lessonFile('a', ['a', 'x']), lessonFile('b', ['b']), lessonFile('moc', [])] });
  expect(filesInPr(p, new Set(['a'])).map((f) => f.path)).toEqual(['.aidev/memory/a.md', '.aidev/memory/moc.md']);
  expect(filesInPr(p, new Set())).toEqual([]);
});

it('đánh dấu sẵn ở màn xem trước: mọi bài học, trừ bài có một file chứa ký tự ẩn', () => {
  const p = preview({ files: [lessonFile('a', ['a']), lessonFile('b', ['b', 'x']), { ...lessonFile('b-cu', ['b']), hidden: true }, lessonFile('moc', [])] });
  expect([...startTaken(p)]).toEqual(['a']);
});

it('dòng file: file mới của bài học đứng trước mục cũ bị thay, trang mục lục ở cuối', () => {
  const p = preview({ files: [{ ...lessonFile('a-cu', ['b']), change: 'modified' }, lessonFile('moc', []), lessonFile('b', ['b'])] });
  expect(fileRows(p).map((r) => [r.key, r.noteId])).toEqual([['b', 'b'], ['.aidev/memory/a-cu.md', undefined], ['.aidev/memory/moc.md', undefined]]);
});

it('đổi cách ghi: cập nhật hay đánh dấu bỏ thì bỏ tên file, nên tên sai không chặn phần sửa sau; đánh dấu bỏ chỉ gửi mục đích', () => {
  const bad = { id: 'Có Dấu', summary: 'x' };
  const target = (action: 'update' | 'supersede' | 'deprecate') => ({ action, id: 'muc-cu' });
  expect(sendableEdit(withTarget(bad, target('update')))).toEqual({ summary: 'x', target: target('update') });
  expect([withTarget(bad, target('supersede')).id, withTarget(bad, undefined)]).toEqual(['Có Dấu', bad]);
  expect(sendableEdit({ summary: ' ', source: '../a', target: target('deprecate') })).toEqual({ target: target('deprecate') });
});

it('T-15-39: lưu xong thì đóng ô sửa; đã gõ tiếp trong lúc lưu thì giữ chữ mới trên bản vừa lưu', () => {
  const saved = item('a', { note: { rev: 2 } }).note;
  const typed = { ...saved.content, why: 'một' };
  const sent = { rev: 1, content: typed };
  expect([afterSave(sent, sent, saved), afterSave(undefined, sent, saved)]).toEqual([null, null]);
  const more = { rev: 1, content: { ...typed, why: 'một hai' } };
  expect(afterSave(more, sent, saved)).toEqual({ rev: 2, content: more.content });
});

it('gộp cái đã bỏ chọn vào cái khác: chỉ kéo theo những cái đang nằm trong nó', () => {
  const notes = [item('a'), item('b'), item('c')];
  // `b` từng gộp vào `a`; bỏ chọn `a` thì `b` hiện lại riêng, nên gộp `a` vào `c` không được mang `b` đi cùng.
  const off = choose(mergeInto(startPick(notes), notes, 'b', 'a'), 'a', false);
  const now = mergeInto(off, notes, 'a', 'c');
  expect(pickState(now, notes)).toMatchObject({ left: 1, lessons: [{ noteId: 'c', merged: ['a'] }] });
});

it('chỉ đánh dấu bỏ một mục thì bài học thiếu ô vẫn vào bản xem trước; đổi sang cách khác thì lại chờ', () => {
  const notes = [item('a', { content: { why: '' } })];
  const pick = choose(startPick(notes), 'a', true);
  const by = (action: 'deprecate' | 'update') => new Map([['a', { target: { action, id: 'cu' } }]]);
  expect(pickState(pick, notes, by('deprecate'))).toMatchObject({ incomplete: [], canPreview: true, lessons: [{ noteId: 'a', edit: { target: { action: 'deprecate' } } }] });
  expect(pickState(pick, notes, by('update'))).toMatchObject({ incomplete: ['a'], canPreview: false });
  expect([notReady(pick, notes, preview({}), by('deprecate')), notReady(pick, notes, preview({}))]).toEqual([[], [{ noteId: 'a', codes: ['missing_why'] }]]);
});

it('đổi cách ghi làm file đang mở mất đi → mở file đầu tiên', () => {
  const p = preview({ files: [lessonFile('b', ['b']), lessonFile('moc', [])] });
  expect([openRow(p, [], '.aidev/memory/cu.md'), openRow(p, [], '.aidev/memory/moc.md'), openRow(p, [{ noteId: 'c' }], 'c'), openRow(preview({}), [], null)]).toEqual(['b', '.aidev/memory/moc.md', 'c', '']);
});

it('bài học bị bỏ dấu: vẫn đọc và chọn lại được, còn trang mục lục và mã băm là của bản sẽ vào PR', () => {
  const moc = (text: string) => ({ ...lessonFile('moc', []), text });
  const all = preview({ batchId: 'B1', contentHash: 'h1', files: [lessonFile('a', ['a']), lessonFile('b', ['b']), moc('a b')], cuts: [{ noteId: 'a', field: 'tags', count: 1 }] });
  const sent = preview({ batchId: 'B2', contentHash: 'h2', files: [lessonFile('b', ['b']), moc('b')] });
  const shown = withLeftOut(all, sent, new Set(['b']));
  expect(shown.files.map((f) => [f.path, f.text])).toEqual([['.aidev/memory/a.md', ''], ['.aidev/memory/b.md', ''], ['.aidev/memory/moc.md', 'b']]);
  expect([shown.batchId, shown.contentHash, shown.cuts]).toEqual(['B2', 'h2', all.cuts]);
  expect(withLeftOut(all, undefined, new Set())).toBe(all);
});

it('R38: tách một nhóm AI gợi ý trả đúng dấu chọn và những cái đã gộp trước đó; lựa chọn khác giữ như bây giờ', () => {
  const all = ['a', 'b', 'c', 'd', 'e'].map((id) => item(id));
  const before = mergeInto(choose(startPick(all), 'a', true), all, 'c', 'b');
  const merged = mergeInto(before, all, 'b', 'a');
  expect(within(merged, all, 'a')).toEqual(['b', 'c']);
  const now = mergeInto(merged, all, 'e', 'd');
  const back = restorePick(now, before, ['a', 'b']);
  expect([within(back, all, 'a'), within(back, all, 'b'), within(back, all, 'd'), [...back.chosen].sort()]).toEqual([[], ['c'], ['e'], ['a', 'b', 'd']]);
});
