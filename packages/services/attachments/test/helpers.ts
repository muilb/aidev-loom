/** PNG chỉ có phần đầu: đủ để đọc loại và cỡ. */
export function png(width: number, height: number, size = 40): Uint8Array<ArrayBuffer> {
  const d = new Uint8Array(size);
  d.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const v = new DataView(d.buffer);
  v.setUint32(16, width);
  v.setUint32(20, height);
  return d;
}

/** JPEG: khối JFIF, một byte đệm, bảng Huffman (C4, không phải SOF), rồi SOF `sof`. */
export function jpeg(width: number, height: number, sof = 0xc2): Uint8Array<ArrayBuffer> {
  const be = (n: number) => [n >> 8, n & 0xff];
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, ...bytes('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xff, 0xc4, 0, 4, 9, 9, 0xff, sof, 0, 11, 8, ...be(height), ...be(width), 1, 1, 0x11, 0]);
}

export const bytes = (text: string) => new Uint8Array(new TextEncoder().encode(text));
