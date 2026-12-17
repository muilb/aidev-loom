// Hiện ký tự vô hình / đảo hướng (review #227).
import { describe, expect, it } from 'vitest';
import { visibleCode, visibleName } from './visibleText.ts';

describe('visibleName / visibleCode', () => {
  it('tên: mọi ký tự điều khiển / định dạng hiện ra, kể cả tab và xuống dòng', () => {
    expect(visibleName('a\u202Eb\u200Bc\td\ne')).toBe('a⟨U+202E⟩b⟨U+200B⟩c⟨U+0009⟩d⟨U+000A⟩e');
  });

  it('code: đảo hướng, vô hình, BOM, ký tự tag, U+2028 / U+2029 hiện ra', () => {
    const tag = (s: string) => [...s].map((c) => String.fromCodePoint(0xe0000 + (c.codePointAt(0) ?? 0))).join('');
    expect(visibleCode(`x\u202Ey\u2066z`)).toBe('x⟨U+202E⟩y⟨U+2066⟩z');
    expect(visibleCode('a\u200Bb\uFEFFc\u2028d\u2029e\u2060f')).toBe('a⟨U+200B⟩b⟨U+FEFF⟩c⟨U+2028⟩d⟨U+2029⟩e⟨U+2060⟩f');
    expect(visibleCode(`ok${tag('hi')}`)).toBe('ok⟨U+E0068⟩⟨U+E0069⟩');
    expect(visibleCode('\u001b[31m')).toBe('⟨U+001B⟩[31m');
  });

  it('code: giữ tab, xuống dòng, CR, ZWJ của emoji ghép và ZWNJ của chữ Ba Tư / chữ Ấn', () => {
    const family = '👨\u200D👩\u200D👧';
    const persian = 'می\u200Cخواهم';
    expect(visibleCode(`a\tb\r\nc ${family} ${persian}`)).toBe(`a\tb\r\nc ${family} ${persian}`);
  });

  it('code: ZWNJ / ZWJ cạnh chữ, số ASCII, _ hoặc $ hiện ra (định danh trông giống nhau)', () => {
    expect(visibleCode('if (isAd\u200Cmin) {')).toBe('if (isAd⟨U+200C⟩min) {');
    expect(visibleCode('const a\u200D = 1;')).toBe('const a⟨U+200D⟩ = 1;');
    expect(visibleCode('x = \u200C$y')).toBe('x = ⟨U+200C⟩$y');
    expect(visibleCode('_\u200D')).toBe('_⟨U+200D⟩');
    expect(visibleCode('// می\u200Cخواهم 👨\u200D👩\u200D👧')).toBe('// می\u200Cخواهم 👨\u200D👩\u200D👧');
  });

  it('tên: ZWNJ vẫn hiện ra (tên file không cần ký tự này để đọc được)', () => {
    expect(visibleName('a\u200Cb')).toBe('a⟨U+200C⟩b');
  });
});
