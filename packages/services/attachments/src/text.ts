// Đọc file chữ và che khoá (F18 R6, R8). Che ngay lúc nhận: bản đã che là bản duy nhất được giữ, xem và gửi; bản gốc không ghi ra đâu.
import { REDACTED, redactSecrets, type TextEncoding } from '@aidev/contracts';

export interface TextRead {
  /** Chữ đã che. */
  text: string;
  encoding: TextEncoding;
  /** Số chỗ đã che. */
  masked: number;
}

/** Phần đầu của file không phải chữ hay gặp: PDF, zip (docx, xlsx), Office cũ, file chạy, ảnh, nén. */
const BINARY_HEADS: readonly (readonly number[])[] = [
  [0x25, 0x50, 0x44, 0x46, 0x2d], [0x50, 0x4b, 0x03, 0x04], [0xd0, 0xcf, 0x11, 0xe0], [0x4d, 0x5a, 0x90], [0x7f, 0x45, 0x4c, 0x46],
  [0x89, 0x50, 0x4e, 0x47], [0xff, 0xd8, 0xff], [0x47, 0x49, 0x46, 0x38], [0x52, 0x49, 0x46, 0x46], [0x1f, 0x8b], [0x37, 0x7a, 0xbc, 0xaf],
];
const BOMS: readonly { bytes: readonly number[]; encoding: TextEncoding }[] = [
  { bytes: [0xef, 0xbb, 0xbf], encoding: 'utf-8' }, { bytes: [0xff, 0xfe], encoding: 'utf-16le' }, { bytes: [0xfe, 0xff], encoding: 'utf-16be' },
];
const startsWith = (d: Uint8Array, bytes: readonly number[]): boolean => bytes.every((b, i) => d[i] === b);

/** UTF-16 không có dấu đầu file: chữ Latinh, dấu phẩy, xuống dòng để lại byte 0 ở đúng một phía. */
function utf16WithoutBom(data: Uint8Array): TextEncoding | null {
  const head = data.subarray(0, 4096);
  if (data.length % 2 !== 0) return null;
  const zeros = [0, 0];
  head.forEach((b, i) => b === 0 && (zeros[i % 2] = (zeros[i % 2] ?? 0) + 1));
  const [even = 0, odd = 0] = zeros;
  if (Math.min(even, odd) > 0 || Math.max(even, odd) * 20 < head.length) return null;
  return odd > 0 ? 'utf-16le' : 'utf-16be';
}

/** Ký tự điều khiển ngoài tab, xuống dòng, sang trang. Chữ thật hầu như không có; dãy số nhị phân thì nhiều. Quá 1/20 thì không phải chữ. */
const mostlyControls = (text: string): boolean => (text.match(/[^\P{Cc}\t\n\r\f]/gu)?.length ?? 0) * 20 > text.length;

/** `strict`: có byte sai thì trả `null`. Không thì byte sai thành ký tự lỗi `\ufffd`, để người dùng xem rồi chọn bảng mã khác. */
function decode(data: Uint8Array, encoding: TextEncoding, strict: boolean): string | null {
  try {
    const text = new TextDecoder(encoding, { fatal: strict }).decode(data);
    if (strict && text.includes('\0')) return null;
    return text.replaceAll('\0', '\ufffd');
  } catch {
    return null;
  }
}

function detect(data: Uint8Array): { raw: string; encoding: TextEncoding } | null {
  const bom = BOMS.find((b) => startsWith(data, b.bytes))?.encoding;
  const marked = bom ?? utf16WithoutBom(data);
  // UTF-8 trước Shift-JIS: chữ nhiều byte của Shift-JIS hầu như không bao giờ đúng luật UTF-8, ngược lại thì có thể.
  for (const encoding of marked ? [marked] : (['utf-8', 'shift_jis'] as const)) {
    const raw = decode(data, encoding, true);
    if (raw !== null) return !bom && marked && mostlyControls(raw) ? null : { raw, encoding };
  }
  return null;
}

const marks = (text: string): number => text.split(REDACTED).length - 1;

/** `chosen`: bảng mã người dùng chọn, nhận cả khi có chữ lỗi. `not_text`: không phải file chữ; `unreadable`: không bảng mã nào đọc được. */
export function readText(data: Uint8Array, chosen?: TextEncoding): TextRead | 'not_text' | 'unreadable' {
  if (BINARY_HEADS.some((h) => startsWith(data, h))) return 'not_text';
  // Byte 0 mà không phải UTF-16: file nhị phân, dù người dùng đã chọn bảng mã.
  if (chosen && !chosen.startsWith('utf-16') && data.includes(0)) return 'not_text';
  const found = chosen ? { raw: decode(data, chosen, false) ?? '', encoding: chosen } : detect(data);
  if (!found) return data.includes(0) ? 'not_text' : 'unreadable';
  const text = redactSecrets(found.raw);
  return { text, encoding: found.encoding, masked: Math.max(0, marks(text) - marks(found.raw)) };
}
