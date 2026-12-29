// Xếp byte DER (ITU-T X.690), chỉ đủ các kiểu mà một chứng chỉ tự ký cần. Không đọc DER từ ngoài vào.

function length(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n]);
  const bytes: number[] = [];
  for (let v = n; v > 0; v = Math.floor(v / 256)) bytes.unshift(v % 256);
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

export function tagged(tag: number, ...parts: Buffer[]): Buffer {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag]), length(body.length), body]);
}

export const sequence = (...parts: Buffer[]): Buffer => tagged(0x30, ...parts);
export const set = (...parts: Buffer[]): Buffer => tagged(0x31, ...parts);
export const octets = (body: Buffer): Buffer => tagged(0x04, body);
export const utf8 = (text: string): Buffer => tagged(0x0c, Buffer.from(text, 'utf8'));
export const bits = (body: Buffer): Buffer => tagged(0x03, Buffer.from([0]), body);
/** `[n]` bao ngoài một giá trị (context, constructed). */
export const context = (n: number, ...parts: Buffer[]): Buffer => tagged(0xa0 + n, ...parts);

/** Số không âm, độ dài nhỏ nhất: bỏ byte 0 thừa ở đầu, thêm một byte 0 khi bit cao nhất bật (nếu không sẽ thành số âm). */
export function unsigned(body: Buffer): Buffer {
  let start = 0;
  while (start < body.length - 1 && body[start] === 0) start++;
  const trimmed = body.subarray(start);
  return tagged(0x02, (trimmed[0] ?? 0) >= 0x80 ? Buffer.concat([Buffer.from([0]), trimmed]) : trimmed);
}

export function oid(text: string): Buffer {
  const [a = 0, b = 0, ...rest] = text.split('.').map(Number);
  const base128 = (n: number): number[] => {
    const out = [n % 128];
    for (let v = Math.floor(n / 128); v > 0; v = Math.floor(v / 128)) out.unshift(0x80 | v % 128);
    return out;
  };
  return tagged(0x06, Buffer.from([a * 40 + b, ...rest.flatMap(base128)]));
}

/** RFC 5280 §4.1.2.5: tới hết năm 2049 dùng UTCTime (hai số năm), từ 2050 dùng GeneralizedTime. Không có phần lẻ của giây. */
export function time(ms: number): Buffer {
  const digits = new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z').replace(/[-:T]/g, '');
  return Number(digits.slice(0, 4)) < 2050 ? tagged(0x17, Buffer.from(digits.slice(2))) : tagged(0x18, Buffer.from(digits));
}
