// Loại và số điểm ảnh từ phần đầu file (F18 R6, AC-18-04; T-18-03).
import { expect, it } from 'vitest';
import { readImageHead } from '../src/image-head.ts';
import { bytes, jpeg, png } from './helpers.ts';

it('PNG, JPEG: đọc đúng loại, rộng, cao; mọi kiểu nén của JPEG', () => {
  expect(readImageHead(png(1920, 1080))).toEqual({ mediaType: 'image/png', width: 1920, height: 1080 });
  expect(readImageHead(png(4_000_000_000, 1))?.width).toBe(4_000_000_000);
  for (const sof of [0xc0, 0xc1, 0xc2]) expect(readImageHead(jpeg(640, 480, sof))).toEqual({ mediaType: 'image/jpeg', width: 640, height: 480 });
});

it('byte nằm giữa một vùng nhớ lớn hơn vẫn đọc đúng chỗ', () => {
  const big = new Uint8Array(100);
  big.set(png(7, 9), 13);
  expect(readImageHead(big.subarray(13, 53))).toMatchObject({ width: 7, height: 9 });
});

it('JPEG chỉ nhận khối cần để vẽ ảnh, ở trước, giữa hay sau các phần dữ liệu ảnh; sau khối kết thúc thì không tính', () => {
  const block = (marker: number, body: number[] | string) => { const b = typeof body === 'string' ? [...bytes(body)] : body; return [0xff, marker, 0, b.length + 2, ...b]; };
  const plain = [...jpeg(5, 5)];
  // Dữ liệu ảnh có byte FF kèm 00, và một chỗ nghỉ (D0): cả hai không phải khối.
  const [scan, end] = [[...block(0xda, [1, 1, 0, 0, 63, 0]), 7, 0xff, 0, 0xe1, 0xff, 0xd0, 9], [0xff, 0xd9]];
  const at = (...parts: number[][]) => readImageHead(new Uint8Array(parts.flat()));
  const everywhere = (b: number[]) => [at(plain.slice(0, 2), b, plain.slice(2), scan, end), at(plain, b, scan, end), at(plain, scan, b, scan, end)];
  const ok = { mediaType: 'image/jpeg', width: 5, height: 5 };
  for (const b of [block(0xdb, [0]), block(0xc4, [0]), block(0xcc, [0]), block(0xdc, [0, 5]), block(0xdd, [0, 1]), block(0xe2, 'ICC_PROFILE\0..'), block(0xee, 'Adobe\0')]) expect(everywhere(b), String(b[1])).toEqual([ok, ok, ok]);
  const refused = [block(0xe1, 'Exif\0\0'), block(0xe2, 'MPF\0'), block(0xe0, 'JFXX\0'), block(0xe0, 'JFIF\0..............'), block(0xee, 'khác'), block(0xed, 'Photoshop'), block(0xfe, 'ghi chú'), block(0xf0, [0]), block(0x01, [0])];
  for (const b of refused) expect(everywhere(b), String(b[1])).toEqual([null, null, null]);
  expect(at(plain, scan, end, block(0xe1, 'Exif'))).toEqual(ok);
  expect(at(plain, plain.slice(2))).toBeNull(); // hai khối cỡ: không biết tin khối nào
});

it('PNG còn khối EXIF hay khối chữ, trước hay sau dữ liệu ảnh → không nhận; chữ đó nằm trong dữ liệu ảnh hay sau khối kết thúc thì không tính', () => {
  const chunk = (type: string, body: number[] = []) => [0, 0, 0, body.length, ...bytes(type), ...body, 0, 0, 0, 0];
  const at = (...parts: number[][]) => readImageHead(new Uint8Array([...png(5, 5, 33), ...parts.flat()]));
  const [data, end] = [chunk('IDAT', [...bytes('eXIf')]), chunk('IEND')];
  for (const type of ['eXIf', 'tEXt', 'zTXt', 'iTXt']) expect([at(chunk(type, [1, 2]), data, end), at(data, chunk(type), end)], type).toEqual([null, null]);
  expect(at(chunk('sRGB', [0]), data, end, chunk('eXIf'))).toEqual({ mediaType: 'image/png', width: 5, height: 5 });
});

it('không phải ảnh, loại khác, phần đầu hỏng hay bị cắt → null, không treo', () => {
  const gif = bytes('GIF89a........................');
  const badIhdr = png(5, 5);
  badIhdr[12] = 0x58;
  const zeroLength = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0xff, 0xe0, 0, 0]);
  const early = new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 4, 1, 2, 0xff, 0xc0, 0, 11, 8, 0, 9, 0, 9]);
  for (const d of [bytes('<svg xmlns="http://www.w3.org/2000/svg"/>'), bytes('MZ....'), gif, badIhdr, png(0, 5), jpeg(0, 5), jpeg(5, 5, 0xc4), zeroLength, early, new Uint8Array(0)]) expect(readImageHead(d)).toBeNull();
  for (let n = 0; n < 24; n++) expect(readImageHead(png(5, 5).subarray(0, n))).toBeNull();
  for (let n = 0; n < 24; n++) expect(readImageHead(jpeg(5, 5).subarray(0, n))).toBeNull();
});
