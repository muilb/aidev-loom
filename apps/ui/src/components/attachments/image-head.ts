// Loại và số điểm ảnh từ phần đầu file, không giải nén (F18 R6). Cửa sổ dùng để chặn sớm ảnh quá lớn; engine tự kiểm lại bản đã vẽ.
export interface ImageHead {
  type: 'png' | 'jpeg' | 'webp' | 'gif';
  width: number;
  height: number;
}

const ascii = (b: Uint8Array, at: number, text: string): boolean => [...text].every((c, i) => b[at + i] === c.charCodeAt(0));

function webp(b: Uint8Array, v: DataView): ImageHead | null {
  const of = (width: number, height: number): ImageHead => ({ type: 'webp', width, height });
  if (ascii(b, 12, 'VP8X')) return of(1 + (v.getUint32(24, true) & 0xffffff), 1 + (v.getUint32(26, true) >>> 8));
  if (ascii(b, 12, 'VP8 ')) return of(v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff);
  if (!ascii(b, 12, 'VP8L')) return null;
  const bits = v.getUint32(21, true);
  return of(1 + (bits & 0x3fff), 1 + ((bits >>> 14) & 0x3fff));
}

/** Khối khung hình (`SOF`) đứng sau các khối thông tin ẩn, dài ngắn tuỳ ảnh. */
function jpeg(b: Uint8Array, v: DataView): ImageHead | null {
  let at = 2;
  while (at + 9 <= b.length) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1] ?? 0;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { type: 'jpeg', width: v.getUint16(at + 7), height: v.getUint16(at + 5) };
    at += 2 + v.getUint16(at + 2);
  }
  return null;
}

/** `null` = không phải ảnh nhận được, hoặc phần đầu hỏng. */
export function imageHead(b: Uint8Array): ImageHead | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let head: ImageHead | null = null;
  if (b.length >= 24 && b[0] === 0x89 && ascii(b, 1, 'PNG\r\n') && ascii(b, 12, 'IHDR')) head = { type: 'png', width: v.getUint32(16), height: v.getUint32(20) };
  else if (b.length >= 10 && ascii(b, 0, 'GIF8')) head = { type: 'gif', width: v.getUint16(6, true), height: v.getUint16(8, true) };
  else if (b.length >= 30 && ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP')) head = webp(b, v);
  else if (b[0] === 0xff && b[1] === 0xd8) head = jpeg(b, v);
  return head && head.width > 0 && head.height > 0 ? head : null;
}
