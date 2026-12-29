// Ngày theo lịch của máy, không lệch theo múi giờ (F13 R19, F17 R4; T-17-21).
import { afterEach, expect, it } from 'vitest';
import { dateTimeFormat, dayKey, shortDay } from '../src/i18n/day.ts';

const saved = process.env.TZ;
afterEach(() => {
  if (saved === undefined) Reflect.deleteProperty(process.env, 'TZ');
  else process.env.TZ = saved;
});

it.each([
  ['Asia/Tokyo', '2027-01-15'], ['Asia/Ho_Chi_Minh', '2027-01-15'], ['UTC', '2027-01-14'], ['America/Los_Angeles', '2027-01-14'],
])('múi giờ %s: ngày của máy là %s, và ngày của sprint hiện đúng như đã lưu', (tz, day) => {
  process.env.TZ = tz;
  expect(dayKey(new Date('2027-01-14T18:30:00Z'))).toBe(day);
  expect([shortDay('2027-01-15', 'vi'), shortDay('2027-01-15', 'ja')]).toEqual(['15/1', '1/15']);
});

it.each([
  ['vi', '09/02/2026 02:05', '29/12/2026 00:00'],
  ['ja', '2026/02/09 02:05', '2026/12/29 00:00'],
] as const)('dateTimeFormat (%s): ngày trước, giờ sau, nửa đêm là 00:00', (lng, morning, midnight) => {
  const f = dateTimeFormat(lng);
  expect([f.format(new Date(2026, 1, 9, 2, 5)), f.format(new Date(2026, 11, 29).getTime())]).toEqual([morning, midnight]);
});
