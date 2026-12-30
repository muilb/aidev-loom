// Bộ che secret nhận cả chữ có ký tự định dạng không nhìn thấy chen giữa (INV-12): khoá vẫn bị che, phần còn lại giữ nguyên
// từng ký tự, kể cả chữ tiếng Việt, tiếng Nhật và emoji ghép.
import { describe, expect, it } from 'vitest';
import { REDACTED, redactSecrets } from '../src/index.ts';

// Secret giả ghép lúc chạy để cổng secret-scan không bắt nhầm.
const j = (...p: string[]): string => p.join('');
const GHP = j('gh', 'p_', 'A1b2C3d4'.repeat(5));
const AKIA = j('AK', 'IA', 'ABCDEFGH12345678');
/** Chen `c` vào giữa khoá, sau ký tự thứ `at`. */
const split = (key: string, c: string, at = 6): string => `${key.slice(0, at)}${c}${key.slice(at)}`;

const HIDDEN: Record<string, string> = {
  'U+200B (cách không rộng)': '\u200B',
  'U+200C': '\u200C',
  'U+200D (nối emoji)': '\u200D',
  'U+2060 (nối từ)': '\u2060',
  'U+FEFF': '\uFEFF',
  'U+00AD (gạch mềm)': '\u00AD',
  'U+202E (đổi chiều)': '\u202E',
  'U+2066 (cô lập chiều)': '\u2066',
  'U+034F': '\u034F',
  'U+FE0F (bộ chọn biến thể)': '\uFE0F',
  'U+E0041 (ký tự thẻ)': '\u{E0041}',
  'U+E0100 (bộ chọn biến thể phụ)': '\u{E0100}',
  'hai ký tự liền nhau': '\u200B\u2060',
};

describe('redactSecrets — ký tự định dạng chen giữa khoá (INV-12)', () => {
  for (const [name, c] of Object.entries(HIDDEN)) {
    it(`INV-12: ${name} trong khoá → khoá bị che, chữ xung quanh giữ nguyên, idempotent`, () => {
      for (const key of [GHP, AKIA]) {
        const out = redactSecrets(`lỗi: ${split(key, c)} hết hạn`);
        expect(out).toBe(`lỗi: ${REDACTED} hết hạn`);
        expect(redactSecrets(out)).toBe(out);
      }
    });
  }

  it('INV-12: chen nhiều chỗ, và ở tên biến của dạng `key: giá trị` → che giá trị, giữ tên biến đúng như gõ', () => {
    expect(redactSecrets(`x ${GHP.split('').join('\u200B')} y`)).toBe(`x ${REDACTED} y`);
    expect(redactSecrets('pass\u200Bword: hunter22 nữa')).toBe(`pass\u200Bword: ${REDACTED} nữa`);
    expect(redactSecrets('Bear\u2060er abcdefgh12345678')).toBe(`Bear\u2060er ${REDACTED}`);
  });

  it('INV-12: mật khẩu trong địa chỉ có ký tự định dạng → che phần đăng nhập, giữ scheme và máy', () => {
    expect(redactSecrets('https://user:p\u200Bass@example.test/a\u200Bb')).toBe(`https://${REDACTED}@example.test/a\u200Bb`);
  });
});

describe('redactSecrets — chữ thường có ký tự định dạng không bị che nhầm; ký tự định dạng ngoài khoá được giữ', () => {
  const TEXTS: Record<string, string> = {
    'tiếng Việt dựng sẵn': 'Người dùng đã đăng nhập, mật khẩu đúng.',
    'tiếng Việt tổ hợp (NFD)': 'Người dùng đã đăng nhập'.normalize('NFD'),
    'tiếng Việt có gạch mềm': 'chuyển\u00ADđổi dữ\u00ADliệu',
    'tiếng Nhật': 'パスワードは正しいです。トークンの期限が切れました。',
    'tiếng Nhật có U+200B ngắt dòng': 'パスワード\u200Bは\u200B正しい',
    'emoji ghép gia đình': 'nhóm 👨\u200D👩\u200D👧\u200D👦 xong',
    'emoji màu da và nghề': '👩🏽\u200D💻 và 🧑🏿\u200D🚀',
    'emoji có bộ chọn biến thể': '❤\uFE0F ✔\uFE0E 1\uFE0F\u20E3',
    'cờ có ký tự thẻ': '🏴\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}',
    'chữ Ả Rập có ký tự đổi chiều': 'abc \u202Bمرحبا\u202C def \u2067x\u2069',
    'BOM đầu và cuối': '\uFEFFdòng đầu\ndòng cuối\u200B',
    'chỉ có ký tự định dạng': '\u200B\u200D\uFEFF',
    'khoá ngắn quá nên không phải khoá': `ghp_\u200Babc`,
  };
  for (const [name, text] of Object.entries(TEXTS)) {
    it(`${name} → không đổi`, () => expect(redactSecrets(text)).toBe(text));
  }

  it('INV-12: khoá đứng cạnh emoji ghép, chữ Việt, chữ Nhật → chỉ khoá bị che, emoji và chữ còn nguyên', () => {
    const fam = '👨\u200D👩\u200D👧';
    expect(redactSecrets(`${fam} ${split(GHP, '\u200D')} ${fam}`)).toBe(`${fam} ${REDACTED} ${fam}`);
    expect(redactSecrets(`Khoá: ${GHP}\u200Bđã lộ`)).toBe(`Khoá: ${REDACTED}\u200Bđã lộ`);
    expect(redactSecrets(`\uFEFF${split(GHP, '\u200B')}\u2060`)).toBe(`\uFEFF${REDACTED}\u2060`);
    expect(redactSecrets(`鍵\u200B${split(AKIA, '\u2060')}\u200Bです`)).toBe(`鍵\u200B${REDACTED}\u200Bです`);
  });
});
