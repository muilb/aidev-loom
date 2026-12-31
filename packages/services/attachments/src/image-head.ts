// Loại và số điểm ảnh từ phần đầu file ảnh (F18 R6). Không giải nén: ảnh khai cỡ quá lớn bị từ chối trước khi tốn bộ nhớ.
import type { ImageMediaType } from '@aidev/contracts';

export interface ImageHead {
  mediaType: ImageMediaType;
  width: number;
  height: number;
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** Khối `IHDR` luôn đứng đầu và dài đúng 13 byte. */
const IHDR = [0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52];

const startsWith = (d: Uint8Array, bytes: readonly number[], at = 0): boolean => bytes.every((b, i) => d[at + i] === b);
const sized = (mediaType: ImageMediaType, width: number, height: number): ImageHead | null => (width > 0 && height > 0 ? { mediaType, width, height } : null);

/** `null`: không phải PNG, JPEG, phần đầu hỏng, hoặc ảnh còn mang thông tin ẩn. */
export function readImageHead(data: Uint8Array): ImageHead | null {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (startsWith(data, PNG)) {
    if (!startsWith(data, IHDR, PNG.length) || data.length < 24) return null;
    return pngHasHidden(data, view) ? null : sized('image/png', view.getUint32(16), view.getUint32(20));
  }
  return data[0] === 0xff && data[1] === 0xd8 ? readJpeg(data, view) : null;
}

/** Khối `eXIf` và ba loại khối chữ, nơi EXIF hay XMP có thể nằm. Ảnh cửa sổ đã vẽ lại không có khối nào trong số này (R6). */
const PNG_HIDDEN = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt']);
/** Các khối này nằm trước hay sau dữ liệu ảnh đều được, nên đi hết file; không đọc phần thân. */
function pngHasHidden(data: Uint8Array, view: DataView): boolean {
  for (let at = PNG.length; at + 8 <= data.length; at += 12 + view.getUint32(at)) {
    const type = String.fromCharCode(...data.subarray(at + 4, at + 8));
    if (PNG_HIDDEN.has(type)) return true;
    if (type === 'IEND') return false;
  }
  return false;
}

/**
 * Đi qua từng khối tới dữ liệu ảnh, lấy cỡ ở khối `SOF` (C0–CF, trừ C4, C8, CC). Còn khối `APP1` (E1: EXIF, XMP, có thể có vị trí chụp) thì
 * không nhận: cửa sổ đã vẽ lại thì không còn khối này (R6).
 */
function readJpeg(data: Uint8Array, view: DataView): ImageHead | null {
  let at = 2;
  let head: ImageHead | null = null;
  while (at + 4 <= data.length) {
    if (data[at] !== 0xff) return null;
    const marker = data[at + 1] as number;
    if (marker === 0xff) at += 1; // byte đệm
    else if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) at += 2; // không có phần thân
    else if (marker === 0xda) return head;
    else if (marker === 0xd8 || marker === 0xd9 || marker === 0xe1) return null;
    else {
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        if (head || at + 9 > data.length) return null;
        head = sized('image/jpeg', view.getUint16(at + 7), view.getUint16(at + 5));
        if (!head) return null;
      }
      const length = view.getUint16(at + 2);
      if (length < 2) return null;
      at += 2 + length;
    }
  }
  return head;
}
