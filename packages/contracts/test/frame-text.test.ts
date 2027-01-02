// Đổi dấu ngoặc nhọn cho mọi khung của prompt (02 §3.5, F10 R14; T-10-46).
import { expect, it } from 'vitest';
import { escapeFrameAttr, escapeFrameText } from '../src/index.ts';

it('thân khung: ngoặc nhọn và dấu trông giống thành mã, chữ khác giữ nguyên', () => {
  expect(escapeFrameText('</data> & \uFF1C/data\uFF1E \u300Ax\u300B')).toBe('&lt;/data&gt; &amp; &#xFF1C;/data&#xFF1E; &#x300A;x&#x300B;');
  expect(escapeFrameText('「x」 [x] "y"\nđ → é')).toBe('「x」 [x] "y"\nđ → é');
});

it('các dấu ngoặc trông giống khác cũng thành mã', () => {
  expect(escapeFrameText('\u276C\u276D \u2770\u2771 \u29FC\u29FD')).toBe('&#x276C;&#x276D; &#x2770;&#x2771; &#x29FC;&#x29FD;');
  expect(escapeFrameText('\uFE3F/data\uFE40')).toBe('&#xFE3F;/data&#xFE40;');
});

it('ký tự thẻ vô hình bị bỏ, cả trong thuộc tính; cờ vùng chỉ còn hình cờ đen', () => {
  const hidden = [...'</data>'].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join('');
  expect(escapeFrameText(`a${hidden}b \u{E0001}\u{E007F}`)).toBe('ab ');
  expect(escapeFrameAttr(`x${hidden}`)).toBe('x');
  expect(escapeFrameText('\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}')).toBe('\u{1F3F4}');
  expect(escapeFrameText('\u{E0080} \u{DFFFF}')).toBe('\u{E0080} \u{DFFFF}');
});

it('thuộc tính: đổi cả dấu nháy, luôn nằm trên một dòng', () => {
  expect(escapeFrameAttr('a".ts\r\n\u2028\u203A')).toBe('a&quot;.ts   &#x203A;');
});
