// T-10-52 (F10 R6e, AC-10-66, AC-10-70): giấu giá trị biến `pr.env` trong chữ lệnh in ra và trong link.
import { REDACTED } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { hideValues, linkHasValue } from '../src/pr-env-mask.ts';

const VALUE = 'khoá>>riêng??~1';
const b64 = (text: string): string => Buffer.from(text).toString('base64');
const inLink = (text: string): string => text.replaceAll('+', '-').replaceAll('/', '_');
const SHAPES: [string, string][] = [
  ['base64', b64(VALUE)],
  ['base64 bỏ dấu =', b64(VALUE).replace(/=+$/, '')],
  ['base64 dùng trong link', inLink(b64(VALUE))],
  ['base64 dùng trong link, bỏ dấu =', inLink(b64(VALUE)).replace(/=+$/, '')],
];

describe('che giá trị trong chữ lệnh in ra', () => {
  it('giá trị thử có đủ ký tự làm các dạng base64 khác nhau', () => {
    expect(new Set(SHAPES.map(([, s]) => s)).size).toBe(4);
  });

  it.each(SHAPES)('%s', (_name, shown) => {
    expect(hideValues(`từ chối ${shown} ở lần 1`, [VALUE])).toBe(`từ chối ${REDACTED} ở lần 1`);
    expect(linkHasValue(`https://git.example.test/a/1?t=${shown}`, [VALUE])).toBe(true);
  });

  it.each(['u:', 'me:', 'oauth2:'])('base64 của `%s` nối với giá trị (đăng nhập Basic) → không còn đoạn nào của giá trị đọc lại được', (user) => {
    const key = 'khoarieng-0123456789';
    const out = hideValues(`Authorization: Basic ${b64(user + key)}`, [key]);
    expect(out).toContain(REDACTED);
    const left = out.replace('Authorization: Basic ', '').split(REDACTED).map((p) => Buffer.from(p, 'base64').toString('utf8')).join('');
    expect(left).not.toMatch(/khoa|rieng|0123|6789/);
  });

  it.each([
    ['dấu nháy và gạch chéo ngược', 'mat"khau\\rieng', JSON.stringify({ token: 'mat"khau\\rieng' })],
    ['chữ ngoài ASCII thoát thành \\u', 'khoá-riêng', '{"token":"kho\\u00e1-ri\\u00eang"}'],
  ])('in dạng JSON: %s', (_name, value, shown) => {
    expect(hideValues(shown, [value])).toBe(`{"token":"${REDACTED}"}`);
  });

  it.each([
    ['user:mật khẩu', 'dev:matkhau-123', 'matkhau-123'],
    ['user:mật khẩu có dấu hai chấm', 'dev:mat:khau-123', 'mat:khau-123'],
    ['địa chỉ có đăng nhập', 'https://dev:matkhau%21123@git.example.test', 'matkhau!123'],
    ['địa chỉ có token đứng một mình', 'https://matkhau-123@git.example.test', 'matkhau-123'],
  ])('lệnh in riêng phần mật khẩu: %s', (_name, value, shown) => {
    expect(hideValues(`sai mật khẩu ${shown}!`, [value])).toBe(`sai mật khẩu ${REDACTED}!`);
    expect(linkHasValue(`https://git.example.test/a/1?p=${encodeURIComponent(shown)}`, [value])).toBe(true);
  });

  it('lệnh bị dừng giữa lúc in → đoạn đầu của giá trị ở cuối output bị che; đoạn ngắn và chữ khác để yên', () => {
    expect(hideValues('đang gửi khoarieng-1', ['khoarieng-123'])).toBe(`đang gửi ${REDACTED}`);
    expect(hideValues(`đang gửi ${b64('khoarieng-123').slice(0, 9)}\n`, ['khoarieng-123'])).toBe(`đang gửi ${REDACTED}`);
    expect(hideValues('đang gửi kh', ['khoarieng-123'])).toBe('đang gửi kh');
    expect(hideValues('khoar rồi dừng', ['khoarieng-123'])).toBe('khoar rồi dừng');
  });

  it('phần ngắn hơn 6 ký tự không che riêng: máy chủ kèm cổng, mật khẩu quá ngắn', () => {
    expect(hideValues('cổng 8443, mã abc', ['git.example.test:8443', 'dev:abc'])).toBe('cổng 8443, mã abc');
  });
});

describe('link PR có giá trị', () => {
  const ORIGIN = 'https://git.example.test/nhom-abc/app';
  const LINK = `${ORIGIN}/-/merge_requests/12`;

  it.each([['tên máy chủ', 'git.example.test'], ['tên máy chủ, chữ hoa', 'GIT.example.test'], ['địa chỉ máy chủ', 'https://git.example.test'], ['tên nhóm', 'nhom-abc']])('AC-10-70: biến là %s, vốn nằm trong `origin` → nhận link', (_name, value) => {
    expect(linkHasValue(LINK, [value], ORIGIN)).toBe(false);
    // Không biết `origin` thì vẫn bỏ.
    expect(linkHasValue(LINK, [value])).toBe(true);
  });

  it('biến khác vẫn làm link bị bỏ, kể cả khi đi cùng biến có trong `origin`', () => {
    expect(linkHasValue(`${LINK}?t=khoarieng-123`, ['git.example.test', 'khoarieng-123'], ORIGIN)).toBe(true);
    expect(linkHasValue(LINK, ['khoarieng-123'], ORIGIN)).toBe(false);
  });
});
