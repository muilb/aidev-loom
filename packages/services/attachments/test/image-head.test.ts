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

it('JPEG còn khối EXIF hay XMP, trước hay sau khối cỡ → không nhận; sau chỗ bắt đầu dữ liệu ảnh thì không phải khối', () => {
  const app1 = [0xff, 0xe1, 0, 8, 0x45, 0x78, 0x69, 0x66, 0, 0];
  const [plain, scan] = [[...jpeg(5, 5)], [0xff, 0xda, 0, 2]];
  const at = (...parts: number[][]) => readImageHead(new Uint8Array(parts.flat()));
  expect([at(plain.slice(0, 2), app1, plain.slice(2)), at(plain, app1, scan)]).toEqual([null, null]);
  expect(at(plain, scan, app1)).toMatchObject({ width: 5, height: 5 });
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
