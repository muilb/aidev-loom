// Khối của app trong mô tả PR (F10 R8b, AC-10-32; T-10-43).
import { describe, expect, it } from 'vitest';
import { prBlock, withBlock } from '../src/runner/pr-block.ts';

const old = prBlock('## Nguồn gốc (aidev)\n\n- Commit: `1`\n');
const next = prBlock('## Nguồn gốc (aidev)\n\n- Commit: `2`\n');

describe('withBlock', () => {
  it('AC-10-32: thay đúng khối app viết lần trước; chữ trước và sau giữ nguyên từng byte, kể cả \\r\\n và dấu cách cuối dòng', () => {
    const [before, after] = ['Trước  \r\n\r\n', '\r\n\r\n  Sau\t\r\n'];
    expect(withBlock(before + old.text + after, next, old.hash)).toBe(before + next.text + after);
    // Sửa trên web GitHub: cả mô tả đổi sang `\r\n`, khối vẫn là khối cũ.
    expect(withBlock(before + old.text.replaceAll('\n', '\r\n') + after, next, old.hash)).toBe(before + next.text + after);
  });

  it.each([
    ['chưa có khối', 'chữ cũ', old.hash],
    ['khối đã bị sửa', `a\n${old.text.replace('Commit', 'commit')}\nb`, old.hash],
    ['không biết khối lần trước', `a\n${old.text}\nb`, null],
    ['khối thiếu dòng đóng', `a\n${old.text.replace('<!-- aidev:end -->', '')}`, old.hash],
    ['dòng đánh dấu nằm giữa câu', `a ${old.text} b`, old.hash],
  ])('AC-10-32: %s → để nguyên, thêm khối mới vào cuối; lần sau chỉ thay khối mới đó', (_name, body, last) => {
    const once = withBlock(body, next, last);
    expect(once).toBe(`${body}\n\n${next.text}`);
    const third = prBlock('- Commit: `3`');
    expect(withBlock(once, third, next.hash)).toBe(`${body}\n\n${third.text}`);
  });

  it('chạy lại khi khối mới đã được ghi → không đổi gì; hai bản giống nhau → chỉ thay bản cuối; mô tả trống → chỉ có khối', () => {
    expect(withBlock(`a\n${next.text}\nb`, next, old.hash)).toBe(`a\n${next.text}\nb`);
    expect(withBlock(`${old.text}\n\n${old.text}`, next, old.hash)).toBe(`${old.text}\n\n${next.text}`);
    expect(withBlock('', next, null)).toBe(next.text);
  });
});
