// Ký tự định dạng không nhìn thấy, cho bộ che secret (`redact.ts`): nhận ra, bỏ đi, và nhớ vị trí trong bản gốc.

/**
 * Nhóm Cf của Unicode (U+200B, U+200D, U+2060, U+FEFF, dấu gạch mềm, ký tự đổi chiều, ký tự thẻ…), bộ chọn biến thể (cả của chữ
 * Mông Cổ), U+034F và các ký tự lấp chỗ trống (U+115F, U+1160, U+3164, U+FFA0, U+2800).
 */
// Dấu nối (bộ chọn biến thể, U+1160) đứng riêng một nhánh để không bị đọc là ghép với ký tự trước nó trong cùng nhóm.
const FORMAT = /[\p{Cf}\u115F\u2800\u3164\uFFA0]|[\u034F\u180B-\u180F\uFE00-\uFE0F\u{E0100}-\u{E01EF}]|\u1160/u;
const FORMAT_ALL = new RegExp(FORMAT.source, 'gu');

export const hasFormat = (text: string): boolean => FORMAT.test(text);
export const withoutFormat = (text: string): string => text.replace(FORMAT_ALL, '');

/** Bảng tra `FORMAT` cho các đơn vị trong BMP, dựng ở lần đầu cần; ngoài BMP thì nhớ theo điểm mã (có trần). */
let bmpFormat: Uint8Array | undefined;
const astralFormat = new Map<number, boolean>();
const ASTRAL_CACHE_MAX = 4_096;

/** Độ dài (đơn vị UTF-16) của ký tự định dạng bắt đầu ở `i`; 0 nếu không phải. */
function formatAt(text: string, i: number): number {
  const cp = text.codePointAt(i) ?? 0;
  if (cp > 0xffff) {
    let hit = astralFormat.get(cp);
    if (hit === undefined) {
      hit = FORMAT.test(String.fromCodePoint(cp));
      if (astralFormat.size < ASTRAL_CACHE_MAX) astralFormat.set(cp, hit);
    }
    return hit ? 2 : 0;
  }
  if (!bmpFormat) {
    bmpFormat = new Uint8Array(0x10000);
    for (let c = 0; c < 0x10000; c++) bmpFormat[c] = FORMAT.test(String.fromCharCode(c)) ? 1 : 0;
  }
  return bmpFormat[cp] ?? 0;
}

/** Bản đã bỏ ký tự định dạng, và vị trí trong bản gốc của từng đơn vị UTF-16 của nó. */
export function stripFormat(text: string): { bare: string; pos: Int32Array } {
  const pos = new Int32Array(text.length);
  const parts: string[] = [];
  let n = 0;
  let from = 0;
  for (let i = 0; i < text.length; ) {
    const len = formatAt(text, i);
    if (len === 0) {
      pos[n++] = i++;
      continue;
    }
    parts.push(text.slice(from, i));
    i += len;
    from = i;
  }
  parts.push(text.slice(from));
  return { bare: parts.join(''), pos: pos.subarray(0, n) };
}
