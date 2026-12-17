// Hiện an toàn chữ do agent / repo đặt (tên file, nội dung diff) trên màn người duyệt dựa vào (F03 R5, F09).
// Ký tự điều khiển / định dạng vô hình (`\p{Cc}`, `\p{Cf}`, U+2028 / U+2029) có thể làm tên file trông như file vô
// hại (U+202E đảo hướng chữ, U+200B vô hình…) → hiện thành `⟨U+XXXX⟩`. Phần tử hiện tên còn bọc `<bdi>`.

const INVISIBLE = /[\p{Cc}\p{Cf}\u2028\u2029]/gu;
/** Ký tự đổi hướng chữ (Trojan Source, CVE-2021-42574) — với nội dung code chỉ thay nhóm này, giữ tab và ZWJ emoji. */
const BIDI = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;

const mark = (c: string) => `⟨U+${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}⟩`;

/** Tên (đường dẫn, rule…): mọi ký tự điều khiển / định dạng thành dạng thấy được. */
export function visibleName(s: string): string {
  return s.replace(INVISIBLE, mark);
}

/** Một dòng code / diff: chỉ ký tự đổi hướng chữ thành dạng thấy được. */
export function visibleCode(s: string): string {
  return s.replace(BIDI, mark);
}
