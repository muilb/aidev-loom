// Bộ che secret nhận cả chữ có ký tự định dạng không nhìn thấy chen giữa (INV-12): khoá vẫn bị che, phần còn lại giữ nguyên
// từng ký tự, kể cả chữ tiếng Việt, tiếng Nhật và emoji ghép.
import { describe, expect, it } from 'vitest';
import { REDACTED, redactSecrets, redactStablePrefix } from '../src/index.ts';
import { rng } from './rng.ts';
import { PHRASES, TOKENS } from './secret-samples.ts';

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
  'U+180B (bộ chọn biến thể chữ Mông Cổ)': '\u180B',
  'U+180E': '\u180E',
  'U+115F (chữ lấp chỗ trống tiếng Hàn)': '\u115F',
  'U+1160': '\u1160',
  'U+3164': '\u3164',
  'U+FFA0': '\uFFA0',
  'U+2800 (ô chữ nổi trống)': '\u2800',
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
    'tiếng Hàn': '비밀번호가 맞습니다. 토큰이 만료되었습니다.',
    'tiếng Hàn tổ hợp (NFD)': '비밀번호가 맞습니다'.normalize('NFD'),
    'tiếng Hàn có chữ lấp chỗ trống': '\u115F\u1161\u11A8 \u1100\u1160 이름\u3164없음 \uFFA0반각',
    'chữ Mông Cổ có bộ chọn biến thể': '\u182E\u1823\u180B\u1829',
    'chữ nổi có ô trống': '\u2813\u2811\u2807\u2800\u283A\u2815',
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
    expect(redactSecrets(`토큰\u3164${split(GHP, '\u3164')}\u3164만료`)).toBe(`토큰\u3164${REDACTED}\u3164만료`);
  });
});

describe('redactSecrets — ký tự định dạng ở mọi vị trí của mọi dạng khoá (INV-12)', () => {
  const FORMATS = /[\u200B\uFEFF\u3164]/g;
  for (const [name, key] of Object.entries({ ...TOKENS, ...PHRASES })) {
    it(`INV-12: ${name} → che như khi không có ký tự định dạng, chữ hiện dần là phần đầu của bản che`, () => {
      const whole = redactSecrets(`lỗi: ${key} hết hạn`);
      expect(whole).toContain(REDACTED);
      for (const c of ['\u200B', '\uFEFF', '\u3164']) {
        for (let at = 0; at <= key.length; at++) {
          const out = redactSecrets(`lỗi: ${split(key, c, at)} hết hạn`);
          expect(out.replace(FORMATS, ''), `${name}, vị trí ${at}`).toBe(whole);
          expect(redactSecrets(out)).toBe(out);
        }
      }
      for (let at = 1; at < key.length; at += 2) {
        const raw = `lỗi: ${split(key, '\uFEFF', at)} hết hạn`;
        const final = redactSecrets(raw);
        for (let n = 0; n <= raw.length; n++) {
          const shown = redactStablePrefix(raw.slice(0, n));
          if (!final.startsWith(shown)) expect.fail(`${name}, vị trí ${at}, cắt ở ${n}: ${JSON.stringify(shown)}`);
        }
      }
    });

    it(`INV-12: ${name}, hai tới bốn ký tự định dạng ở chỗ bất kỳ → che như khi không có`, () => {
      const next = rng(20261231);
      const whole = redactSecrets(`lỗi: ${key} hết hạn`);
      for (let i = 0; i < 200; i++) {
        let hidden = key;
        for (let left = 2 + Math.floor(next() * 3); left > 0; left--) hidden = split(hidden, '\u200B', Math.floor(next() * (hidden.length + 1)));
        expect(redactSecrets(`lỗi: ${hidden} hết hạn`).replace(FORMATS, ''), JSON.stringify(hidden)).toBe(whole);
      }
    });
  }
});

describe('redactSecrets — sinh ngẫu nhiên với ký tự định dạng (INV-12)', () => {
  const FORMATS = ['\u200B', '\u200D', '\uFEFF', '\u00AD', '\u2060', '\uFE0F', '\u202E', '\u180B', '\u3164', '\u2800', '\u{E0041}'];
  const PIECES = [...FORMATS, ...FORMATS, 'a', 'Z', '7', ' ', '\n', '-', '_', '.', ':', '=', '"', '@', '/', 'gh', 'p_', 'sk-', 'AK', 'IA',
    'ABCDEFGH12345678', 'A1b2C3d4A1b2C3d4', 'ey', 'J', 'Bearer ', 'token=', 'password: ', 'https://', 'alice:Hunter2pass', 'Người dùng',
    'パスワード', '비밀번호', '👨\u200D👩\u200D👧', '🙂'];
  const strip = (t: string): string => t.replace(/[\p{Cf}\u115F\u2800\u3164\uFFA0]|[\u034F\u180B-\u180F\uFE00-\uFE0F\u{E0100}-\u{E01EF}]|\u1160/gu, '');
  const cases = (seed: number): string[] => {
    const next = rng(seed);
    const piece = (): string => PIECES[Math.floor(next() * PIECES.length)] ?? '';
    return Array.from({ length: 1500 }, () => Array.from({ length: Math.floor(next() * 40) }, piece).join(''));
  };

  it('INV-12: cùng hạt giống thì cùng dãy chữ và cùng kết quả che (chạy hai lần)', () => {
    const [first, second] = [cases(20261230), cases(20261230)];
    expect(second).toEqual(first);
    expect(second.map(redactSecrets)).toEqual(first.map(redactSecrets));
  });

  it('INV-12: với mọi chữ sinh ra, che rồi bỏ ký tự định dạng thì che lại không lộ thêm khoá nào; che lần hai không đổi', () => {
    for (const text of cases(20261230)) {
      const out = redactSecrets(text);
      // Bỏ ký tự định dạng khỏi bản che (như bộ nhớ dự án làm) không nối ra khoá mới mà bộ che bắt được.
      expect(redactSecrets(strip(out)), JSON.stringify(text)).toBe(strip(out));
      expect(redactSecrets(out), JSON.stringify(text)).toBe(out);
    }
  });

  it('INV-12: bỏ rồi che và che rồi bỏ: ký tự định dạng vừa là ranh giới của khoá, vừa không tách được khoá', () => {
    const sk = ['sk', 'abcdefghijklmnop'].join('-');
    expect(redactSecrets(`x\u200B${sk}`)).toBe(`x\u200B${REDACTED}`);
    expect(redactSecrets(`x ${split(GHP, '\u200B')}`)).toBe(`x ${REDACTED}`);
  });

  it('INV-12: chữ hiện dần có ký tự định dạng → phần đã hiện luôn là phần đầu của bản che cuối', () => {
    const all = cases(20261231);
    for (let i = 0; i + 1 < all.length; i += 2) {
      const raw = all[i] ?? '';
      const shown = redactStablePrefix(raw);
      const later = redactSecrets(raw + (all[i + 1] ?? ''));
      expect(later.startsWith(shown), `${JSON.stringify(raw)} → ${JSON.stringify(shown)} / ${JSON.stringify(later)}`).toBe(true);
      for (let n = 0; n <= raw.length; n += 3) {
        expect(redactSecrets(raw).startsWith(redactStablePrefix(raw.slice(0, n))), JSON.stringify(raw.slice(0, n))).toBe(true);
      }
    }
  });
});
