// T-15-38: luật chọn bài học (F15 R38, R39, F17 R52; AC-15-38).
import type { MemoryNote } from '@aidev/contracts';
import { expect, it } from 'vitest';
import { bytesLeft, choose, justChanged, LESSON_FRAME_BYTES, mergedInto, mergeInto, missingParts, needsSource, pickState, preselected, readSource, review, startPick, unmerge, type PickNote } from './lesson-pick.ts';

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
  const pick = mergeInto(choose(startPick(before), 'a', true), 'b', 'a');
  const edited = (id: string) => before.map((n) => (n.note.id === id ? { note: { ...n.note, rev: 2 } } : n));
  expect(pickState(pick, edited('c'))).toMatchObject({ changed: [], canPreview: true });
  const now = edited('b');
  expect(pickState(pick, now)).toMatchObject({ changed: ['b'], canPreview: false });
  const b = (now[1] as PickNote).note;
  expect(justChanged(pick, b)).toBe(true);
  expect(pickState(review(pick, b), now)).toMatchObject({ changed: [], canPreview: true });
  expect(justChanged(startPick([]), b)).toBe(false);
});

it('gộp: cái nhận được chọn và nhận luôn những cái đã gộp trước; không gộp vòng; tách ra thì hết', () => {
  const notes = [item('a'), item('b'), item('c')];
  const one = mergeInto(choose(startPick(notes), 'b', true), 'a', 'b');
  const two = mergeInto(one, 'b', 'c');
  expect([mergedInto(two, 'c').sort(), [...two.chosen]]).toEqual([['a', 'b'], ['c']]);
  expect(pickState(two, notes)).toMatchObject({ chosen: 1, left: 0, lessons: [{ noteId: 'c', merged: ['a', 'b'] }] });
  expect(mergeInto(two, 'c', 'a')).toBe(two);
  expect(mergeInto(two, 'c', 'c')).toBe(two);
  expect(mergedInto(unmerge(two, 'a'), 'c')).toEqual(['b']);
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
  ['https://git.example.com/o/r/pull/812', { pr: 'https://git.example.com/o/r/pull/812' }],
  [' https://git.example.com/o/r/-/merge_requests/7#note ', { pr: 'https://git.example.com/o/r/-/merge_requests/7#note' }],
  ['docs/auth.md', { doc: 'docs/auth.md' }],
  ['docs\\auth.md', { doc: 'docs/auth.md' }],
  ['https://git.example.com/o/r', null],
  ['http://git.example.com/o/r/pull/1', null],
  ['https://u:p@git.example.com/o/r/pull/1', null],
  ['javascript:alert(1)', null],
  ['../ngoai/a.md', null],
  ['/etc/a.md', null],
  ['C:\\a.md', null],
  ['docs//a.md', null],
  ['docs/\u202ea.md', null],
  ['   ', null],
])('nguồn người dùng gõ %j → %j', (text, want) => {
  expect(readSource(text)).toEqual(want);
});
