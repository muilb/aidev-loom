// Hiện an toàn chữ do agent / repo đặt (tên file, nội dung diff) trên màn người duyệt dựa vào (F03 R5, F09).
// Ký tự điều khiển / định dạng vô hình (`\p{Cc}`, `\p{Cf}`, U+2028 / U+2029) có thể làm tên file trông như file vô
// hại (U+202E đảo hướng chữ, U+200B vô hình…) hoặc giấu chữ trong nội dung (ký tự tag U+E0000–U+E007F dùng để giấu
// lệnh nhắm vào LLM) → hiện thành `⟨U+XXXX⟩`. Phần tử hiện tên còn bọc `<bdi>`.

const INVISIBLE = /[\p{Cc}\p{Cf}\u2028\u2029]/gu;
/**
 * Nội dung code / diff / output: như tên nhưng giữ tab, xuống dòng, CR (file CRLF); vẫn đánh dấu ký tự đổi hướng chữ
 * (Trojan Source, CVE-2021-42574), U+200B, U+FEFF, ký tự tag, U+2028 / U+2029.
 */
const INVISIBLE_IN_CODE = /(?![\t\n\r])[\p{Cc}\p{Cf}\u2028\u2029]/gu;
/**
 * ZWNJ U+200C / ZWJ U+200D cần cho chữ Ba Tư, chữ Ấn, emoji ghép nên được giữ; nhưng ECMAScript cho phép chúng trong
 * định danh (`isAd` + U+200C + `min` trông như `isAdmin`), nên đánh dấu khi đứng cạnh chữ / số ASCII, `_` hoặc `$`.
 */
const JOINERS = new Set(['\u200c', '\u200d']);
const ASCII_WORD = /[\w$]/;

const mark = (c: string) => `⟨U+${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}⟩`;

/** Tên (đường dẫn, rule…): mọi ký tự điều khiển / định dạng thành dạng thấy được. */
export function visibleName(s: string): string {
  return s.replace(INVISIBLE, mark);
}

/** Một dòng code / diff / output: ký tự vô hình thành dạng thấy được, trừ tab, xuống dòng, CR, ZWJ / ZWNJ trong chữ không phải ASCII. */
export function visibleCode(s: string): string {
  return s.replace(INVISIBLE_IN_CODE, (c: string, at: number) => {
    if (!JOINERS.has(c)) return mark(c);
    return ASCII_WORD.test(s.charAt(at - 1)) || ASCII_WORD.test(s.charAt(at + 1)) ? mark(c) : c;
  });
}

/**
 * Ký tự không vẽ gì hoặc trông như dấu cách mà không thuộc `\p{Cc}` / `\p{Cf}`: chữ rỗng Hangul (U+3164…), variation
 * selector, U+00A0, U+3000… `visibleCode` để nguyên vì chúng hợp lệ trong văn bản; trong một lệnh sắp chạy thì chúng đổi
 * nghĩa lệnh mà người đọc không thấy.
 */
const HIDDEN_IN_COMMAND = /(?![ \t\n])[\p{Default_Ignorable_Code_Point}\p{Zs}\r]/gu;

/** Lệnh người dùng duyệt trước khi cho chạy (màn tin cậy, F12 R2, INV-21): `visibleCode`, thêm CR và mọi ký tự vô hình / dấu cách lạ. */
export function visibleCommand(s: string): string {
  return visibleCode(s).replace(HIDDEN_IN_COMMAND, mark);
}
