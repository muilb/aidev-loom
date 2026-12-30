// T-17-72: đọc lý do Windows không tự chạy được trạm. Mẫu lấy từ một lần thật, đã bỏ tên máy.
import { expect, it } from 'vitest';
import { lastLaunch, parseLaunch } from '../../src/setup/last-launch.ts';

const event = (id: number, data: string): string =>
  `<Event xmlns='http://schemas.microsoft.com/win/2004/08/events/event'><System><EventID>${id}</EventID><TimeCreated SystemTime='2026-12-30T01:59:34.9582323Z'/></System><EventData><Data Name='TaskName'>\\AIDev Station</Data>${data}</EventData></Event>\r\n`;
const at = Date.UTC(2026, 11, 30, 1, 59, 34, 958);

it.each([
  ['Windows không gọi được', event(101, "<Data Name='ResultCode'>2147942487</Data>"), { at, failedCode: '2147942487' }],
  ['đã gọi được', event(100, "<Data Name='UserContext'>x</Data>"), { at, failedCode: null }],
  ['chưa có lần nào', '', null],
  ['chữ lạ', '<Event/>', null],
])('%s', (_, xml, expected) => {
  expect(parseLaunch(xml)).toEqual(expected);
});

it('hỏi Windows thật thì không ném lỗi, kể cả khi nhật ký tắt hay không phải Windows', () => {
  expect(() => lastLaunch()).not.toThrow();
});
