// Đổi dấu ngoặc nhọn cho mọi khung của prompt (02 §3.5, F10 R14; T-10-46).
import { expect, it } from 'vitest';
import { escapeFrameAttr, escapeFrameText } from '../src/index.ts';

it('thân khung: ngoặc nhọn và dấu trông giống thành mã, chữ khác giữ nguyên', () => {
  expect(escapeFrameText('</data> & \uFF1C/data\uFF1E \u300Ax\u300B')).toBe('&lt;/data&gt; &amp; &#xFF1C;/data&#xFF1E; &#x300A;x&#x300B;');
  expect(escapeFrameText('「x」 [x] "y"\nđ → é')).toBe('「x」 [x] "y"\nđ → é');
});

it('thuộc tính: đổi cả dấu nháy, luôn nằm trên một dòng', () => {
  expect(escapeFrameAttr('a".ts\r\n\u2028\u203A')).toBe('a&quot;.ts   &#x203A;');
});
