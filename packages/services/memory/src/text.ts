// Chữ lấy từ DB (tiêu đề, yêu cầu, finding, đường dẫn…) trước khi vào `MemoryUnit` (F15 R3, INV-12; T-15-04): che secret rồi
// mới cắt, vì cắt trước làm khoá cụt đi và bộ che không còn nhận ra.
import { redactSecrets, utf8Bytes } from '@aidev/contracts';

/** Màu ANSI; ký tự điều khiển và ký tự không nhìn thấy (zero-width, đảo chiều, tag…), trừ tab và xuống dòng. */
const HIDDEN = /\p{Cc}\[\d[\d;]*m|(?![\t\n\r])[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;

/** Che secret và bỏ ký tự ẩn, giữ xuống dòng. Che hai lần: ký tự ẩn có thể tách đôi khoá, bỏ nó đi lại có thể nối khoá với chữ đứng trước. */
export const safeText = (s: string): string => redactSecrets(redactSecrets(s).replace(HIDDEN, ''));

/** ≤ `max` ký tự (tính cả `…`), không cắt đôi cặp surrogate. */
export const clip = (s: string, max: number): string => (s.length <= max ? s : `${s.slice(0, max - 1).replace(/[\ud800-\udbff]$/, '')}…`);

/** Một dòng đã che, ≤ `max` ký tự. */
export const safeLine = (s: string, max: number): string => clip(safeText(s).replace(/\s+/g, ' ').trim(), max);

/** Đường dẫn dùng nguyên văn; bị che, có ký tự ẩn hay quá dài thì bỏ, vì sửa một phần sẽ trỏ tới file khác. */
export const usablePath = (p: string, max: number): boolean => p !== '' && safeLine(p, max) === p;

/** Các phần tử đầu, tổng không quá `maxBytes` byte UTF-8 (mỗi phần tử tính thêm một ký tự ngăn). */
export function within(items: readonly string[], maxBytes: number): string[] {
  let left = maxBytes;
  const over = items.findIndex((s) => (left -= utf8Bytes(s) + 1) < 0);
  return items.slice(0, over < 0 ? items.length : over);
}

/** ≤ `max` byte UTF-8, không để lại nửa ký tự. */
export const clipBytes = (s: string, max: number): string => (utf8Bytes(s) <= max ? s : Buffer.from(s, 'utf8').subarray(0, max).toString('utf8').replace(/\ufffd+$/, ''));
