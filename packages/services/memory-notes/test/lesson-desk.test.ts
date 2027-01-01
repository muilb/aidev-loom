// T-17-103: ghi nhớ nào của sprint dựng được thành bài học, và tên người chốt ghi vào kho (F15 R38, R39; F17 R52).
import type { StationNote } from '@aidev/contracts';
import { expect, it } from 'vitest';
import { stationDesk } from '../src/lesson-desk.ts';
import type { StationSprint } from '../src/station.ts';

const id = (n: number) => String(n).padStart(26, '0');
const AN = id(500);
const note = (n: number, over: Partial<StationNote> = {}): StationNote => ({
  id: id(n), sprintId: id(900), cardId: id(800), origin: 'user', content: { outcome: 'success', title: 'T', what: 'x', why: 'y', next: 'z', paths: [], tags: [] }, stop: null, commit: null, prUrl: null,
  memberId: AN, deviceId: id(600), rev: 1, edited: false, late: false, wantedBy: [], state: 'chosen', lesson: null, mergedInto: null, decidedBy: AN, decidedAt: 5,
  lessonPrUrl: null, making: null, createdAt: 1, updatedAt: 1, ...over,
});
const sprint = (notes: StationNote[], name = 'An'): StationSprint => ({ name: 'Sprint 1', notes, me: name, memberName: (x) => (x === AN ? name : null), cardKey: () => 'WEB-1' });
const desk = (notes: StationNote[], decidedOnly = true) => stationDesk(id(1), sprint(notes), decidedOnly);
const reason = (fn: () => unknown): unknown => {
  try {
    fn();
  } catch (err) {
    return (err as { error: { reason?: string; code: string } }).error.reason ?? (err as { error: { code: string } }).error.code;
  }
  return null;
};

it.each([['an@nhom.example', 'an'], ['An', 'An'], ['@nhom.example', 'member'], ['  ', 'member'], ['An an@nhom.example', 'An an'], ['an＠nhom.example', 'an']])('tên người chốt `%s` vào kho thành `%s`, không có địa chỉ email', (name, shown) => {
  const d = stationDesk(id(1), sprint([note(1)], name), true);
  expect(d.decided({ noteId: id(1) })).toEqual({ by: shown, at: 5 });
  // Chưa chốt thì tính theo máy này, ngày của lần xem trước.
  expect(stationDesk(id(1), sprint([note(1, { state: 'open', decidedBy: null, decidedAt: null })], name), false).decided({ noteId: id(1) })).toEqual({ by: shown, at: null });
});

it('chỉ dựng đúng bài học đã chốt: đủ các ghi nhớ gộp, chưa có PR, chưa bỏ', () => {
  const pair = [note(1), note(2, { mergedInto: id(1) }), note(3, { state: 'dropped' })];
  expect(desk(pair).notes({ noteId: id(1), merged: [id(2)] }).map((n) => n.id)).toEqual([id(1), id(2)]);
  expect(reason(() => desk(pair).notes({ noteId: id(1) }))).toBe('state');
  expect(reason(() => desk(pair).notes({ noteId: id(1), merged: [id(2), id(3)] }))).toBe('state');
  expect(reason(() => desk(pair).notes({ noteId: id(2) }))).toBe('state');
  expect(reason(() => desk(pair).notes({ noteId: id(3) }))).toBe('state');
  expect(reason(() => desk(pair).notes({ noteId: id(9) }))).toBe('not_found');
  expect(reason(() => desk([note(1, { lessonPrUrl: 'https://git.example.test/nhom/web/pull/1' })]).notes({ noteId: id(1) }))).toBe('pr_exists');
});

it('chưa chốt thì xem trước được, chưa tạo PR được', () => {
  const open = [note(1, { state: 'open' }), note(2, { state: 'open' })];
  expect(desk(open, false).notes({ noteId: id(1), merged: [id(2)] })).toHaveLength(2);
  expect(reason(() => desk(open).notes({ noteId: id(1) }))).toBe('not_decided');
});
