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

const isPng = (d: Uint8Array): boolean => startsWith(d, PNG);
const isJpeg = (d: Uint8Array): boolean => d[0] === 0xff && d[1] === 0xd8;
/** Theo vài byte đầu; ảnh hỏng cũng tính. */
export const looksLikeImage = (d: Uint8Array): boolean => isPng(d) || isJpeg(d);

/** `null`: không phải PNG, JPEG, ảnh hỏng, hoặc có khối không nhận. */
export function readImageHead(data: Uint8Array): ImageHead | null {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (isPng(data)) {
    if (!startsWith(data, IHDR, PNG.length) || data.length < 24) return null;
    return pngHasHidden(data, view) ? null : sized('image/png', view.getUint32(16), view.getUint32(20));
  }
  return isJpeg(data) ? readJpeg(data, view) : null;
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

/** Khối cần để vẽ ảnh: cỡ (C0–CF, gồm bảng C4 và CC), bảng lượng tử, khoảng nghỉ, số dòng, và ba khối về màu với chữ mở đầu của chúng. */
const JPEG_TABLES = new Set([0xdb, 0xdc, 0xdd]);
const JPEG_COLOR = new Map([[0xe0, 'JFIF\0'], [0xe2, 'ICC_PROFILE\0'], [0xee, 'Adobe']]);
const isSof = (marker: number): boolean => marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

function drawsJpeg(marker: number, body: Uint8Array): boolean {
  const opening = JPEG_COLOR.get(marker);
  if (opening === undefined) return isSof(marker) || marker === 0xc4 || marker === 0xcc || JPEG_TABLES.has(marker);
  // JFIF dài đúng 14 byte khi không kèm ảnh nhỏ.
  return String.fromCharCode(...body.subarray(0, opening.length)) === opening && (marker !== 0xe0 || body.length === 14);
}

/** Đi qua từng khối tới hết ảnh, lấy cỡ ở khối `SOF`. Chỉ nhận khối cần để vẽ ảnh; ảnh cửa sổ đã vẽ lại chỉ có những khối này (R6). */
function readJpeg(data: Uint8Array, view: DataView): ImageHead | null {
  let at = 2;
  let head: ImageHead | null = null;
  let scanned = false;
  while (at + 4 <= data.length) {
    if (data[at] !== 0xff) {
      if (!scanned) return null;
      at = data.indexOf(0xff, at); // dữ liệu ảnh
      if (at < 0) break;
      continue;
    }
    const marker = data[at + 1] as number;
    if (marker === 0xff) at += 1; // byte đệm
    else if ((scanned && marker === 0) || (marker >= 0xd0 && marker <= 0xd7)) at += 2; // không có phần thân
    else if (marker === 0xd9) return head;
    else {
      const end = at + 2 + view.getUint16(at + 2);
      if (end < at + 4) return null;
      if (marker === 0xda) {
        if (!head) return null;
        scanned = true;
      } else if (!drawsJpeg(marker, data.subarray(at + 4, end))) return null;
      else if (isSof(marker)) {
        if (head || at + 9 > data.length) return null; // hai khối cỡ: không biết tin khối nào
        head = sized('image/jpeg', view.getUint16(at + 7), view.getUint16(at + 5));
        if (!head) return null;
      }
      at = end;
    }
  }
  return head;
}
