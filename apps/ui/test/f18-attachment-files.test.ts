// F18 R1, R6 phần cửa sổ: đọc phần đầu ảnh, vẽ lại, đọc clipboard. Ảnh thật chạy qua canvas ở e2e (AC-18-18).
import { ATTACHMENT_LIMITS as L, type ImageMediaType } from '@aidev/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerFakeAttachments } from '../src/components/attachments/fake.ts';
import { imageHead } from '../src/components/attachments/image-head.ts';
import { redrawImage, type OpenImage } from '../src/components/attachments/redraw.ts';
import { attachmentName, sendDraft } from '../src/components/attachments/send.ts';
import { readPaste } from '../src/components/attachments/transfer.ts';
import { createFakeEngine } from '../src/dev/fake-engine.ts';

const text = (s: string) => [...s].map((c) => c.charCodeAt(0));
const be32 = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const png = (w: number, h: number) => new Uint8Array([0x89, ...text('PNG\r\n\x1a\n'), 0, 0, 0, 13, ...text('IHDR'), ...be32(w), ...be32(h)]);
const gif = (w: number, h: number) => new Uint8Array([...text('GIF89a'), w & 255, w >> 8, h & 255, h >> 8]);
/** Khối EXIF đứng trước khung hình, và một khối `C4` trông giống khung hình. */
const jpeg = (w: number, h: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 6, 1, 2, 3, 4, 0xff, 0xc4, 0, 3, 9, 0xff, 0xff, 0xc2, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 3]);
const webp = (kind: string, body: number[]) => new Uint8Array([...text('RIFF'), 0, 0, 0, 0, ...text(`WEBP${kind}`), 0, 0, 0, 0, ...body, ...Array<number>(12).fill(0)]);

describe('phần đầu ảnh (F18 R6)', () => {
  it('đúng loại và cỡ của PNG, GIF, JPEG, ba dạng WebP', () => {
    expect(imageHead(png(1920, 1080))).toEqual({ type: 'png', width: 1920, height: 1080 });
    expect(imageHead(gif(300, 200))).toEqual({ type: 'gif', width: 300, height: 200 });
    expect(imageHead(jpeg(4000, 3000))).toEqual({ type: 'jpeg', width: 4000, height: 3000 });
    expect(imageHead(webp('VP8X', [0, 0, 0, 0, 0xff, 0x03, 0, 0xff, 0x01, 0]))).toEqual({ type: 'webp', width: 1024, height: 512 });
    expect(imageHead(webp('VP8 ', [0, 0, 0, 0x9d, 1, 0x2a, 0x40, 0x01, 0xf0, 0x40]))).toEqual({ type: 'webp', width: 320, height: 240 });
    expect(imageHead(webp('VP8L', [0x2f, 0x3f, 0xc1, 0x3b, 0]))).toEqual({ type: 'webp', width: 320, height: 240 });
  });

  it('không phải ảnh nhận được, bị cụt hay cỡ bằng 0 → null, không ném lỗi', () => {
    for (const b of [new Uint8Array(), new Uint8Array(text('<svg xmlns="http://www.w3.org/2000/svg">')), png(0, 5), png(5, 5).slice(0, 20), jpeg(9, 9).slice(0, 12), webp('XXXX', [])]) expect(imageHead(b)).toBeNull();
  });
});

describe('vẽ lại ảnh (F18 R6)', () => {
  /** `size`: cỡ file ra theo loại và chất lượng. */
  function canvas(width: number, height: number, size: (type: ImageMediaType, q?: number) => number) {
    const tries: [number, number, ImageMediaType, number?][] = [];
    let closed = 0;
    const open = async (): Promise<OpenImage> => ({
      width, height,
      encode: async (w, h, type, q) => (tries.push(q === undefined ? [w, h, type] : [w, h, type, q]), new Blob([new Uint8Array(size(type, q))])),
      close: () => void closed++,
    });
    return { open, tries, closed: () => closed };
  }

  it('cạnh dài về đúng trần, giữ tỉ lệ; ảnh nhỏ giữ nguyên cỡ', async () => {
    const big = canvas(5152, 2000, () => 10);
    expect((await redrawImage(new Blob([png(5152, 2000)]), big.open)).length).toBe(10);
    expect(big.tries).toEqual([[L.imageEdge, 1000, 'image/png']]);
    const small = canvas(80, 60, () => 10);
    await redrawImage(new Blob([jpeg(80, 60)]), small.open);
    expect(small.tries).toEqual([[80, 60, 'image/jpeg', 0.9]]);
  });

  it('PNG quá nặng → JPEG giảm dần chất lượng; vẫn quá → báo, không thu nhỏ thêm; luôn trả lại bộ nhớ', async () => {
    const heavy = L.imageBytes + 1;
    const ok = canvas(100, 100, (_t, q) => (q === 0.75 ? L.imageBytes : heavy));
    await redrawImage(new Blob([png(100, 100)]), ok.open);
    expect(ok.tries.map((t) => t.slice(2))).toEqual([['image/png'], ['image/jpeg', 0.9], ['image/jpeg', 0.75]]);
    const never = canvas(100, 100, () => heavy);
    await expect(redrawImage(new Blob([png(100, 100)]), never.open)).rejects.toMatchObject({ reason: 'image_too_large' });
    expect([ok.closed(), never.closed()]).toEqual([1, 1]);
  });

  it('quá nặng hay quá nhiều điểm ảnh → từ chối mà không mở ảnh', async () => {
    const c = canvas(1, 1, () => 1);
    await expect(redrawImage(new Blob([png(10_000, 5_001)]), c.open)).rejects.toMatchObject({ reason: 'too_many_pixels' });
    await expect(redrawImage(new Blob([new Uint8Array(L.sourceImageBytes + 1)]), c.open)).rejects.toMatchObject({ reason: 'source_too_large' });
    await expect(redrawImage(new Blob(['<svg/>']), c.open)).rejects.toMatchObject({ reason: 'unsupported_type' });
    expect(c.closed()).toBe(0);
    await expect(redrawImage(new Blob([png(9, 9)]), () => Promise.reject(new Error('x')))).rejects.toMatchObject({ reason: 'unreadable_image' });
  });
});

describe('gửi thành bản nháp (F18 R6)', () => {
  afterEach(() => vi.unstubAllGlobals());

  function setup() {
    const redrawn = png(8, 6);
    const drawn: Blob[] = [];
    vi.stubGlobal('createImageBitmap', async (file: Blob) => (drawn.push(file), { width: 8, height: 6, close() {} }));
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ drawImage() {}, fillRect() {} }), toBlob: (done: (b: Blob) => void) => done(new Blob([redrawn])) }) });
    const engine = createFakeEngine();
    registerFakeAttachments(engine);
    const sent = () => engine.calls.filter((c) => c.name === 'attachment.add').map((c) => c.input);
    return { engine, drawn, redrawn, sent };
  }

  it.each([['PNG', png(80, 60)], ['JPEG', jpeg(80, 60)]])('%s không có `file.type` vẫn được vẽ lại, engine chỉ nhận bản đã vẽ', async (_, bytes) => {
    const { engine, drawn, redrawn, sent } = setup();
    await sendDraft(engine, new File([bytes], 'anh'));
    expect(drawn).toHaveLength(1);
    expect(sent()).toEqual([{ name: 'anh', data: redrawn }]);
  });

  it('có `file.type` ảnh mà không phải ảnh nhận được (SVG) → từ chối ở cửa sổ', async () => {
    const { engine, sent } = setup();
    await expect(sendDraft(engine, new File(['<svg/>'], 'hinh.svg', { type: 'image/svg+xml' }))).rejects.toMatchObject({ reason: 'unsupported_type' });
    expect(sent()).toEqual([]);
  });

  it('file chữ gửi nguyên, kèm bảng mã đã chọn; quá trần hay trống → từ chối, không đọc cả file', async () => {
    const { engine, drawn, sent } = setup();
    await sendDraft(engine, new File(['abc'], 'a.txt', { type: 'text/plain' }), 'shift_jis');
    expect(sent()).toEqual([{ name: 'a.txt', data: new Uint8Array(text('abc')), encoding: 'shift_jis' }]);
    const big = new File(['abc'], 'b.txt');
    Object.defineProperty(big, 'size', { value: L.textBytes + 1 });
    const read = vi.spyOn(big, 'arrayBuffer');
    await expect(sendDraft(engine, big)).rejects.toMatchObject({ reason: 'text_too_large' });
    await expect(sendDraft(engine, new File([], 'c.txt'))).rejects.toMatchObject({ reason: 'empty_file' });
    expect([read.mock.calls.length, drawn.length, sent().length]).toEqual([0, 0, 1]);
  });
});

describe('clipboard và tên file', () => {
  const clip = (plain: string, files: File[]) => ({ files, getData: () => plain }) as unknown as DataTransfer;
  const shot = new File(['x'], 'image.png', { type: 'image/png' });
  const doc = new File(['x'], 'a.txt', { type: 'text/plain' });

  it('AC-18-01: chỉ có ảnh → đính kèm ngay; có chữ kèm ảnh (Excel) → chỉ giữ ảnh để hỏi', () => {
    expect(readPaste(clip('', [shot, doc]))).toEqual({ files: [shot, doc], extra: [] });
    expect(readPaste(clip('A\tB', [shot, doc]))).toEqual({ files: [], extra: [shot] });
  });

  it('tên có đường dẫn, ký tự điều khiển hay quá dài vẫn gửi được, giữ đuôi file', () => {
    expect(attachmentName('a\\b/c\n.txt')).toBe('a_b_c_.txt');
    expect(attachmentName(`${'x'.repeat(300)}.csv`)).toMatch(/^x{251}\.csv$/);
    expect(attachmentName('')).toBe('_');
  });
});
