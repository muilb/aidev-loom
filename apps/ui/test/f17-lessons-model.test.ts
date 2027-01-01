// Chốt bài học của sprint (F17 R52; T-17-102), hàm thuần.
import { expect, it } from 'vitest';
import { pickState, startPick } from '../src/components/notes/lesson-pick.ts';
import { daysLeft, decidedPick, decision, waitingForPr } from '../src/screens/board/close/lessons-model.ts';
import { defaultFakeBoard, fakeId } from '../src/screens/board/fake-data.ts';
import { fakeStationNote } from '../src/screens/board/fake-notes.ts';
import { toRows } from '../src/screens/board/notes/notes-model.ts';

const id = (n: number) => fakeId('T', 900 + n);
const rows = (...notes: ReturnType<typeof fakeStationNote>[]) => toRows(notes, defaultFakeBoard(), 'p', '?');
const all = (...ns: number[]) => new Set(ns.map(id));

it('R52: ghi nhớ tới sau lúc mở màn hay vừa bị sửa thì không bị bỏ; bài học bị bỏ dấu hoặc thiếu ô thì để nguyên', () => {
  const before = rows(...[1, 2, 3, 4, 5].map((n) => fakeStationNote(n, n <= 3 ? { wantedBy: ['a'], ...(n === 3 ? { content: { why: '' } } : {}) } : {})));
  const pick = startPick(before);
  const now = [...before.map((r) => (r.note.id === id(5) ? { ...r, note: { ...r.note, rev: 2 } } : r)), ...rows(fakeStationNote(6))];
  expect(decision('s', { pick, rows: now, state: pickState(pick, now), taken: all(1), start: all(1, 2, 3, 4, 5) })).toEqual({ sprintId: 's', chosen: [{ noteId: id(1), rev: 1, merged: [] }], dropped: [{ noteId: id(4), rev: 1 }] });
  expect(decision('s', { pick, rows: [], state: pickState(pick, []), taken: new Set(), start: new Set() })).toBeNull();
});

it('AC-17-66: phần đã chốt dựng lại được ở máy khác; cái đã có PR thì không tính', () => {
  const notes = [fakeStationNote(1, { state: 'chosen' }), fakeStationNote(2, { state: 'chosen', mergedInto: id(1) }), fakeStationNote(3, { state: 'chosen', lessonPrUrl: 'https://x.example/pull/1' }), fakeStationNote(4, { state: 'chosen', mergedInto: id(3) }), fakeStationNote(5)];
  expect(waitingForPr(notes).map((n) => n.id)).toEqual([id(1)]);
  const { pick, held } = decidedPick(notes);
  expect([[...pick.chosen], [...pick.into], [...held]]).toEqual([[id(1)], [[id(2), id(1)]], [id(1), id(2)]]);
});

it('R52: số ngày còn giữ ghi nhớ tính từ lúc đóng sprint; sprint còn mở thì đủ 30; đồng hồ máy lệch cũng không quá 30 hay dưới 1', () => {
  const DAY = 86_400_000;
  const at = 100 * DAY;
  expect([null, at, at - 1, at - 20 * DAY, at - 29 * DAY - 1, at - 40 * DAY, at + 2 * DAY].map((c) => daysLeft(c, at))).toEqual([30, 30, 30, 10, 1, 1, 30]);
});
