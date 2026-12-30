// Đổi dấu ngoặc nhọn trong chữ đặt vào khung của prompt (02 §3.5, F10 R14): nội dung không đóng được khung. Mọi nơi dựng khung dùng
// chung file này, để danh sách dấu trông giống không lệch nhau.

/** Dấu ngoặc nhọn dạng khác (toàn khổ, cỡ nhỏ, đơn, kép, và chữ trông giống): agent có thể đọc như `<`, `>`. */
const LOOKALIKE = /[\uFF1C\uFF1E\uFE64\uFE65\u2039\u203A\u27E8\u27E9\u2329\u232A\u3008\u3009\u02C2\u02C3\u1438\u1433\u276E\u276F\u00AB\u00BB\u300A\u300B\u276C\u276D\u2770\u2771\u29FC\u29FD]/g;

/** Chữ trong thân khung: `&`, `<`, `>` và các dấu trông giống thành mã. */
export const escapeFrameText = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(LOOKALIKE, (c) => `&#x${c.charCodeAt(0).toString(16).toUpperCase()};`);

/** Giá trị thuộc tính của khung: thêm dấu nháy, và luôn nằm trên một dòng. */
export const escapeFrameAttr = (s: string): string => escapeFrameText(s).replace(/"/g, '&quot;').replace(/[\p{Cc}\u2028\u2029]/gu, ' ');
