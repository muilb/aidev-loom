// Phân loại test đang tắt / chạy có điều kiện cho trace-check. Mã test giả nằm trong chuỗi nên trace-check chạy trên repo này không đọc.
import { describe, expect, it } from 'vitest';
import { type TestState, readTestIds } from '../lib/test-ids.ts';

const states = (source: string): Record<string, TestState> => Object.fromEntries(readTestIds(source).map((t) => [t.id, t.state]));
const stateOf = (source: string): TestState | undefined => states(source)['AC-01-01'];

describe('test-ids: đọc ID', () => {
  it('từ it / test / describe, mọi kiểu nháy, nhiều ID trong một tên, tên của `.each`', () => {
    const source = [
      "it('AC-01-01: x', () => {});",
      'describe("INV-02 và AC-01-02", () => {});',
      'test.describe.serial(`AC-01-03 ${name}`, () => {});',
      "it.each([['a']])('AC-01-04 %s', () => {});",
      'it.each`a\n${1}`("AC-01-05 $a", () => {});',
      "it.only('AC-01-06', () => {});",
    ].join('\n');
    expect(states(source)).toEqual({
      'AC-01-01': 'on', 'INV-02': 'on', 'AC-01-02': 'on', 'AC-01-03': 'on', 'AC-01-04': 'on', 'AC-01-05': 'on', 'AC-01-06': 'on',
    });
  });

  it('không đọc chú thích, chuỗi chứa mã test, dữ liệu của `.each` hay lời gọi không phải khai báo test', () => {
    const source = [
      "// it('AC-01-01: tạm bỏ', () => {});",
      `const fixture = "it('AC-01-02', () => {})";`,
      "it.each(['AC-01-03'])('ca %s', () => {});",
      "test.info('AC-01-04');",
      "expect('AC-01-05', () => {});",
    ].join('\n');
    expect(readTestIds(source)).toEqual([]);
  });
});

describe('test-ids: trạng thái', () => {
  it.each([
    "it.skip('AC-01-01', () => {});",
    "it.todo('AC-01-01');",
    "it('AC-01-01');",
    "xit('AC-01-01', () => {});",
    "it.fails('AC-01-01', () => {});",
    "it.skip.each([1])('AC-01-01', () => {});",
    "test.fixme('AC-01-01', async () => {});",
    "it('AC-01-01', { skip: true }, () => {});",
    "it('AC-01-01', { timeout: 5, todo: true }, () => {});",
    "it('AC-01-01', (ctx) => { ctx.skip(); });",
    "it('AC-01-01', (ctx) => { return ctx.skip('chưa làm'); });",
    "test('AC-01-01', () => { test.fixme(true, 'chưa làm'); });",
    "describe.skip('nhóm', () => { it('AC-01-01', () => {}); });",
    "test.describe.skip('nhóm', () => { test('AC-01-01', () => {}); });",
    "describe('nhóm', () => { test.skip(); it('AC-01-01', () => {}); });",
    "describe.skip('nhóm', () => { describe('con', () => { it.runIf(win)('AC-01-01', () => {}); }); });",
  ])('đang tắt: %s', (source) => {
    expect(stateOf(source)).toBe('off');
  });

  it.each([
    "it.skipIf(process.platform === 'win32')('AC-01-01', () => {});",
    "it.runIf(win)('AC-01-01', () => {});",
    "describe.skipIf(process.env.AIDEV_REAL !== '1')('thật', () => { it('AC-01-01', () => {}); });",
  ])('chạy có điều kiện: %s', (source) => {
    expect(stateOf(source)).toBe('conditional');
  });

  it.each([
    "it('AC-01-01', { skip: false, timeout: 5 }, () => {});",
    "it('AC-01-01', runCase);",
    "it('AC-01-01', (ctx) => { if (!denied) return ctx.skip(); });",
    "test('AC-01-01', () => { test.skip(isMac, 'chỉ Windows'); });",
    "describe('nhóm', () => { it.skip('khác', () => {}); it('AC-01-01', () => {}); });",
    "describe('nhóm', () => { it.skip('khác'); it('AC-01-01', () => {}); });",
  ])('vẫn bật: %s', (source) => {
    expect(stateOf(source)).toBe('on');
  });

  it('một ID có cả test tắt và test bật: giữ đủ từng test để trace-check tự gộp', () => {
    expect(readTestIds("it.skip('AC-01-01 a', () => {}); it('AC-01-01 b', () => {});")).toEqual([
      { id: 'AC-01-01', state: 'off' },
      { id: 'AC-01-01', state: 'on' },
    ]);
  });
});
