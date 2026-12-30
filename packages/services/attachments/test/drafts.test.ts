// Nhận bản nháp (F18 R6, R7, R18; AC-18-04, AC-18-06; T-18-03).
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type ApiError, type ApiFailure, ATTACHMENT_LIMITS, AttachmentSchema } from '@aidev/contracts';
import { createDrafts, MAX_DRAFTS } from '../src/index.ts';
import { bytes, jpeg, png } from './helpers.ts';

let root = '';
let dir = '';
let errors: unknown[] = [];
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-dinh-kem-'));
  dir = path.join(root, 'tmp', 'attachments');
  errors = [];
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

let n = 0;
const open = () => createDrafts({ dir, newId: () => `01JF${String(++n).padStart(22, '0')}`, onError: (e) => errors.push(e) });
const files = () => (fs.existsSync(dir) ? fs.readdirSync(dir) : []);
function refused(name: string, data: Uint8Array): Pick<ApiError, 'reason' | 'details'> | null {
  try {
    open().add({ name, data });
    return null;
  } catch (err) {
    const { code, reason, details, message } = (err as ApiFailure).error;
    expect([code, files(), message.includes(name)]).toEqual(['validation_failed', [], false]);
    return { reason, ...(details ? { details } : {}) } as Pick<ApiError, 'reason' | 'details'>;
  }
}

describe('nhận ảnh', () => {
  it('giữ đúng byte đã nhận, tên file trên đĩa là mã chứ không phải tên gốc; mô tả đúng với contracts', () => {
    const drafts = open();
    const data = png(1920, 1080);
    const a = drafts.add({ name: 'khách hàng A.jpg', data });
    expect(AttachmentSchema.parse(a)).toEqual({ id: a.id, kind: 'image', name: 'khách hàng A.jpg', mediaType: 'image/png', bytes: 40, width: 1920, height: 1080 });
    const draft = drafts.get(a.id);
    expect(files()).toEqual([a.id]);
    expect(draft?.hash).toBe(createHash('sha256').update(data).digest('hex'));
    expect(new Uint8Array(fs.readFileSync(draft?.file ?? ''))).toEqual(data);
    expect(drafts.add({ name: 'a', data: jpeg(3, 4) })).toMatchObject({ mediaType: 'image/jpeg', width: 3, height: 4 });
  });

  it('AC-18-04: `anh.png` thật ra là SVG hay file chạy → từ chối theo nội dung; không để lại file', () => {
    for (const text of ['<svg xmlns="http://www.w3.org/2000/svg"/>', 'MZ\u0090\u0000']) expect(refused('anh.png', bytes(text))).toEqual({ reason: 'unsupported_type' });
    expect(refused('anh.png', new Uint8Array(0))).toEqual({ reason: 'empty_file' });
  });

  it('AC-18-04, AC-18-06: quá cạnh dài khai ở phần đầu file, hay quá cỡ → từ chối, kèm mức và số thật; đúng bằng trần thì nhận', () => {
    const { imageEdge, imageBytes } = ATTACHMENT_LIMITS;
    expect(refused('a.png', png(60_000, 60_000))).toEqual({ reason: 'image_too_large', details: { limit: imageEdge, actual: 60_000 } });
    expect(refused('a.png', png(10, imageEdge + 1))).toEqual({ reason: 'image_too_large', details: { limit: imageEdge, actual: imageEdge + 1 } });
    expect(refused('a.png', png(10, 10, imageBytes + 1))).toEqual({ reason: 'image_too_large', details: { limit: imageBytes, actual: imageBytes + 1 } });
    expect(refused('a.png', png(imageEdge, imageEdge, imageBytes))).toBeNull();
  });

  it('R6: tên thuộc danh sách nhạy cảm → không nhận, dù nội dung là ảnh; không phân biệt hoa thường, dấu chấm hay cách cuối', () => {
    for (const name of ['.env', '.ENV.local', '.env.', 'may-chu.pem', 'a.KEY ', '.npmrc', '.git-credentials', '.credentials.json', 'auth.json']) expect(refused(name, png(5, 5)), name).toEqual({ reason: 'sensitive_name' });
    for (const name of ['.env.example', 'environment.png', 'key.png']) expect(refused(name, png(5, 5)), name).toBeNull();
  });
});

describe('R18: bản nháp', () => {
  it('bỏ ra → xoá file; bỏ lần nữa hay mã lạ → không lỗi, bản khác còn nguyên', () => {
    const drafts = open();
    const [a, b] = [drafts.add({ name: 'a.png', data: png(1, 1) }), drafts.add({ name: 'b.png', data: png(2, 2) })];
    drafts.remove(a.id);
    drafts.remove(a.id);
    drafts.remove('01JF9999999999999999999999');
    expect([files(), drafts.get(a.id), drafts.get(b.id)?.attachment, errors]).toEqual([[b.id], undefined, b, []]);
  });

  it('ghi hỏng giữa chừng → báo lỗi, không để lại file dở, không giữ bản nháp', () => {
    const drafts = open();
    const real = fs.writeFileSync;
    const write = vi.spyOn(fs, 'writeFileSync').mockImplementationOnce((file, data, opts) => {
      real(file, (data as Uint8Array).subarray(0, 5), opts);
      throw new Error('ENOSPC');
    });
    expect(() => drafts.add({ name: 'a.png', data: png(1, 1) })).toThrow('ENOSPC');
    write.mockRestore();
    expect([files(), errors]).toEqual([[], []]);
    expect(drafts.add({ name: 'a.png', data: png(1, 1) }).name).toBe('a.png');
  });

  it('đủ trần số bản nháp → không nhận thêm, không để lại file; bỏ một bản thì nhận lại được', () => {
    const drafts = open();
    const kept = Array.from({ length: MAX_DRAFTS }, () => drafts.add({ name: 'a.png', data: png(1, 1) }));
    const more = () => drafts.add({ name: 'b.png', data: png(1, 1) });
    expect(more).toThrow(expect.objectContaining({ error: expect.objectContaining({ code: 'conflict', details: { limit: MAX_DRAFTS, actual: MAX_DRAFTS + 1 } }) }));
    expect(files()).toHaveLength(MAX_DRAFTS);
    drafts.remove(kept[0]?.id ?? '');
    expect(more().name).toBe('b.png');
  });

  it('mở app → xoá mọi bản nháp sót lại, không đụng gì ngoài thư mục đó', () => {
    const id = open().add({ name: 'a.png', data: png(1, 1) }).id;
    fs.writeFileSync(path.join(root, 'tmp', 'khac'), 'x');
    const drafts = open();
    expect([files(), drafts.get(id), fs.readdirSync(path.join(root, 'tmp'))]).toEqual([[], undefined, ['khac']]);
    expect(drafts.add({ name: 'b.png', data: png(1, 1) }).name).toBe('b.png');
  });
});
