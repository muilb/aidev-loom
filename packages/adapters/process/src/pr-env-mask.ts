// Giấu giá trị các biến `pr.env` (F10 R6e, T-10-52): lệnh tạo PR có thể in lại chúng ở nhiều dạng, không kèm tên biến nên bộ che chung
// (`redactSecrets`) không nhận ra. Hàm thuần: nhận giá trị, không đọc môi trường.
import { REDACTED } from '@aidev/contracts';

/** Giá trị ngắn hơn chừng này không che chắc được (che `1` hay `true` thì hỏng câu chữ), nên không truyền và coi như chưa có. */
export const SECRET_MIN = 6;
/** Đoạn đầu của giá trị ở cuối output ngắn hơn chừng này thì để yên: không nói lên gì, mà che thì hỏng câu chữ. */
const CUT_MIN = 3;

/** Phần mật khẩu trong `user:mật khẩu` hay trong địa chỉ có đăng nhập: công cụ có thể chỉ in riêng phần đó. */
function passwordOf(value: string): string | undefined {
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return /:(.*)$/s.exec(value)?.[1]?.trim();
  const login = /^[^/]*\/\/([^/?#]*)@/.exec(value)?.[1];
  if (login === undefined) return undefined;
  const password = login.includes(':') ? login.slice(login.indexOf(':') + 1) : login;
  try {
    return decodeURIComponent(password);
  } catch {
    return password;
  }
}

/** Mọi chuỗi phải giấu: từng giá trị, và phần mật khẩu của nó khi đủ dài. */
const secretsOf = (values: readonly string[]): string[] =>
  [...new Set(values.flatMap((v) => [v, passwordOf(v) ?? '']))].filter((v) => v.length >= SECRET_MIN);

/**
 * Base64 của giá trị, kể cả khi nó nằm giữa chuỗi khác (`user:token` của đăng nhập Basic): vị trí lẻ 0, 1, 2 byte cho ba chuỗi khác nhau,
 * mỗi chuỗi lấy phần chỉ phụ thuộc vào giá trị. Có cả dạng bỏ dấu `=` và dạng dùng trong link (`-`, `_`).
 */
function base64Of(value: string): string[] {
  const bytes = Buffer.from(value);
  const whole = bytes.toString('base64');
  const inner = [0, 1, 2].map((skip) =>
    Buffer.concat([Buffer.alloc(skip), bytes]).toString('base64').slice(Math.ceil((skip * 8) / 6), Math.floor(((skip + bytes.length) * 8) / 6)));
  return [whole, whole.replace(/=+$/, ''), ...inner].flatMap((b) => [b, b.replaceAll('+', '-').replaceAll('/', '_')]);
}

/** Giá trị nằm trong một chuỗi JSON: `"`, `\` và ký tự điều khiển được thoát; có công cụ thoát cả chữ ngoài ASCII. */
function jsonOf(value: string): string[] {
  const text = JSON.stringify(value).slice(1, -1);
  return [text, text.replace(/[^\0-\x7f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)];
}

/** Các dạng của một chuỗi. Dài trước, để dạng ngắn không xẻ dạng dài. */
function shapesOf(secrets: readonly string[]): string[] {
  const shapes = secrets.flatMap((v) => {
    const url = encodeURIComponent(v);
    return [v, url, url.replace(/%[0-9A-F]{2}/g, (h) => h.toLowerCase()), ...base64Of(v), ...jsonOf(v)];
  });
  return [...new Set(shapes)].sort((a, b) => b.length - a.length);
}

/** Lệnh bị dừng giữa lúc in thì output kết thúc bằng đoạn đầu của giá trị: che đoạn dài nhất tìm được. */
function hideCut(text: string, shapes: readonly string[]): string {
  let cut = 0;
  for (const v of shapes) {
    for (let n = Math.min(v.length - 1, text.length); n >= CUT_MIN && n > cut; n--) if (text.endsWith(v.slice(0, n))) cut = n;
  }
  return cut === 0 ? text : `${text.slice(0, -cut)}${REDACTED}`;
}

/** Che mọi dạng của `values` trong chữ lệnh in ra. */
export function hideValues(text: string, values: readonly string[]): string {
  const shapes = shapesOf(secretsOf(values));
  return hideCut(shapes.reduce((out, v) => out.replaceAll(v, REDACTED), text.trimEnd()), shapes);
}

/**
 * Link đi vào DB, event và màn hình: có giá trị ở bất kỳ dạng nào thì bỏ cả link. `origin`: trang web của repo, đã bỏ phần đăng nhập; giá trị
 * vốn nằm trong đó (tên máy chủ, tên nhóm) không phải bí mật, và link PR nào cũng có nó.
 */
export function linkHasValue(url: string, values: readonly string[], origin?: string): boolean {
  const known = origin?.toLowerCase() ?? '';
  let plain = url;
  try {
    plain = decodeURIComponent(url);
  } catch {
    // Có `%` không phải mã hoá: chỉ so nguyên văn.
  }
  const [low, lowPlain] = [url.toLowerCase(), plain.toLowerCase()];
  return shapesOf(secretsOf(values).filter((v) => !known.includes(v.toLowerCase()))).some((v) => low.includes(v.toLowerCase()) || lowPlain.includes(v.toLowerCase()));
}
