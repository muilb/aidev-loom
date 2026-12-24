// Bộ đếm token **ước lượng** của memory (F15 R11, R19): một chỗ cho khối chèn (`Packer`), số lần agent đọc và eval. Không gọi API.
// Đo với Claude thật (T-15-19): thấp hơn token thật ~1,6–1,7 lần với tiếng Việt; hệ số chốt cùng trần memory (Q1-F15-5, ADR-018).

/** Ký tự / token theo chữ viết (cùng hệ số spike S10 của bộ ước lượng Jev): khối có chữ Việt / Nhật dùng hệ số nhỏ nhất. */
const CHARS_PER_TOKEN = { en: 3.68, vi: 3.24, ja: 2.14 } as const;
const JA_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uff66-\uff9f]/;
const VI_RE = /[ăâđêôơưĂÂĐÊÔƠƯ\u1ea0-\u1ef9]/;

/**
 * Ngôn ngữ của một mục (R19), đoán theo chữ viết: chữ Nhật nhiều hơn chữ có dấu tiếng Việt → `ja`, có chữ tiếng Việt → `vi`, còn lại
 * `en`. Mục tiếng Việt viết không dấu ra `en`.
 */
export function langOf(text: string): 'vi' | 'ja' | 'en' {
  const count = (re: RegExp) => text.normalize('NFC').match(new RegExp(re, 'gu'))?.length ?? 0;
  const [ja, vi] = [count(JA_RE), count(VI_RE)];
  return ja > vi ? 'ja' : vi > 0 ? 'vi' : 'en';
}

/** Token ước lượng của một đoạn chữ (R11). */
export function estimateMemoryTokens(text: string): number {
  return new TokenMeter().add(text).tokens;
}

/** Đếm dần, cho cùng kết quả với ước lượng cả khối (hệ số theo chữ viết của toàn bộ nội dung). */
export class TokenMeter {
  chars = 0;
  vi = false;
  ja = false;
  add(s: string): this {
    this.chars += s.length;
    this.vi ||= VI_RE.test(s);
    this.ja ||= JA_RE.test(s);
    return this;
  }
  get tokens(): number {
    const ratio = Math.min(CHARS_PER_TOKEN.en, this.vi ? CHARS_PER_TOKEN.vi : Infinity, this.ja ? CHARS_PER_TOKEN.ja : Infinity);
    return Math.ceil(this.chars / ratio);
  }
  peek(s: string): number {
    const m = new TokenMeter();
    Object.assign(m, { chars: this.chars, vi: this.vi, ja: this.ja });
    return m.add(s).tokens;
  }
}
