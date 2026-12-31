// F13 R2: rút gọn trường dài để payload event vừa 8 KB.
import { EVENT_PAYLOAD_MAX_BYTES } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { encodeEvent, EVENT_FIELD_MAX_BYTES, EVENT_TEXT_CUT, eventList, eventText } from '../src/index.ts';

const bytes = (v: unknown) => Buffer.byteLength(JSON.stringify(v), 'utf8');

describe('eventText', () => {
  it('F13 R2: vừa đúng trần → giữ nguyên; hơn một byte → cắt và ghi rõ đã cắt', () => {
    const fits = 'a'.repeat(EVENT_FIELD_MAX_BYTES - 2);
    expect(eventText(fits)).toBe(fits);
    const cut = eventText(`${fits}a`);
    expect(cut.endsWith(EVENT_TEXT_CUT)).toBe(true);
    expect(bytes(cut)).toBe(EVENT_FIELD_MAX_BYTES);
  });

  it.each([
    ['tiếng Việt có dấu', 'ữ'.repeat(8000)], ['nhiều dòng', 'ý\n'.repeat(4000)], ['ký tự điều khiển', '\u0001'.repeat(8000)], ['dấu nháy', '"\\'.repeat(4000)],
    ['emoji (cặp surrogate)', '😀'.repeat(4000)], ['surrogate lẻ', '\ud83d'.repeat(8000)],
  ])('F13 R2: 8 000 ký tự, %s → phần đầu dài nhất vừa trần, không cắt đôi ký tự', (_name, text) => {
    const cut = eventText(text);
    const head = cut.slice(0, -EVENT_TEXT_CUT.length);
    expect(text.startsWith(head)).toBe(true);
    expect(bytes(cut)).toBeLessThanOrEqual(EVENT_FIELD_MAX_BYTES);
    expect(bytes(cut)).toBeGreaterThan(EVENT_FIELD_MAX_BYTES - 12);
    if (text.startsWith('😀')) expect(head).toBe('😀'.repeat(head.length / 2));
  });
});

describe('eventList', () => {
  it('F13 R2: danh sách vừa → giữ nguyên; dài hơn → các mục đầu dài nhất có thể', () => {
    expect(eventList([])).toEqual([]);
    expect(eventList(['a.ts', 'b.ts'])).toEqual(['a.ts', 'b.ts']);
    const files = Array.from({ length: 500 }, (_, i) => `src/thư mục/module-${i}/index.ts`);
    const cut = eventList(files);
    expect(cut).toEqual(files.slice(0, cut.length));
    expect(bytes(cut)).toBeLessThanOrEqual(EVENT_FIELD_MAX_BYTES);
    expect(bytes(files.slice(0, cut.length + 1))).toBeGreaterThan(EVENT_FIELD_MAX_BYTES);
  });

  it('một đường dẫn dài hơn cả trần → vẫn còn một mục, đã cắt', () => {
    const cut = eventList(['x'.repeat(9000), 'b.ts']);
    expect(cut).toHaveLength(1);
    expect(cut[0]?.endsWith(EVENT_TEXT_CUT)).toBe(true);
  });

  it('phần chừa lại đủ cho các trường còn lại của payload', () => {
    const payload = { approvalId: '0'.repeat(26), checkedSha: 'a'.repeat(40), reason: eventText('ữ'.repeat(8000)), violations: 1_000_000 };
    expect(encodeEvent({ type: 'policy_override', actor: 'user', payload }).payloadJson.length).toBeGreaterThan(0);
    expect(bytes(payload)).toBeLessThan(EVENT_PAYLOAD_MAX_BYTES);
  });
});

// Khoá giả dựng lúc chạy để secret-scan không báo nhầm.
const KEY = `ghp_${'a1B2'.repeat(9)}`;

describe('che khoá trước khi ghi event (INV-12)', () => {
  it('eventText, eventList: khoá bị che, phần còn lại giữ nguyên', () => {
    expect(eventText(`bỏ qua vì token ${KEY} đã huỷ`)).toBe('bỏ qua vì token [REDACTED] đã huỷ');
    expect(eventList(['a.ts', `keys/${KEY}.txt`])).toEqual(['a.ts', 'keys/[REDACTED].txt']);
  });

  it('khoá nằm đúng chỗ cắt → không để lại nửa khoá', () => {
    const cut = eventText(`${'ý '.repeat(EVENT_FIELD_MAX_BYTES / 3 - 8)}${KEY} ${'ý '.repeat(500)}`);
    expect(cut.endsWith(EVENT_TEXT_CUT)).toBe(true);
    expect(cut).not.toContain('ghp_');
  });
});
