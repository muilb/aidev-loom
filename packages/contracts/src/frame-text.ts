// Đổi dấu ngoặc nhọn trong chữ đặt vào khung của prompt (02 §3.5, F10 R14): nội dung không đóng được khung. Mọi nơi dựng khung dùng
// chung file này, để danh sách dấu trông giống không lệch nhau.

/** Dấu ngoặc nhọn dạng khác (toàn khổ, cỡ nhỏ, đơn, kép, và chữ trông giống): agent có thể đọc như `<`, `>`. */
const LOOKALIKE = /[\uFF1C\uFF1E\uFE64\uFE65\u2039\u203A\u27E8\u27E9\u2329\u232A\u3008\u3009\u02C2\u02C3\u1438\u1433\u276E\u276F\u00AB\u00BB\u300A\u300B\u276C\u276D\u2770\u2771\u29FC\u29FD\uFE3F\uFE40]/g;

/**
 * Ký tự thẻ Unicode (U+E0000–U+E007F): không hiện ra nhưng mô hình vẫn đọc được, nên bỏ đi. Cờ vùng dạng emoji (Anh, Scotland, Wales)
 * dùng dải này; bỏ đi thì cờ chỉ còn hình cờ đen, chấp nhận được.
 */
const TAG_CHARS = /[\u{E0000}-\u{E007F}]/gu;

/** Chữ trong thân khung: bỏ ký tự thẻ; `&`, `<`, `>` và các dấu trông giống thành mã. */
export const escapeFrameText = (s: string): string =>
  s.replace(TAG_CHARS, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(LOOKALIKE, (c) => `&#x${c.charCodeAt(0).toString(16).toUpperCase()};`);

/** Giá trị thuộc tính của khung: thêm dấu nháy, và luôn nằm trên một dòng. */
export const escapeFrameAttr = (s: string): string => escapeFrameText(s).replace(/"/g, '&quot;').replace(/[\p{Cc}\u2028\u2029]/gu, ' ');
