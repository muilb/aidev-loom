// Đọc file chữ và che khoá (F18 R6, R8; AC-18-05, AC-18-07; T-18-04).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type ApiFailure, AttachmentSchema, type TextEncoding } from '@aidev/contracts';
import { createDrafts, type Drafts } from '../src/index.ts';
import { readText } from '../src/text.ts';
import { bytes, png } from './helpers.ts';

const utf16 = (text: string, big = false, bom = true) => {
  const d = new Uint8Array((text.length + (bom ? 1 : 0)) * 2);
  const v = new DataView(d.buffer);
  [...(bom ? '\ufeff' : ''), ...text].forEach((c, i) => v.setUint16(i * 2, c.charCodeAt(0), !big));
  return d;
};
/** "日本語テスト" và "ｱ" ở Shift-JIS. */
const SJIS = new Uint8Array([0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea, 0x83, 0x65, 0x83, 0x58, 0x83, 0x67, 0x0d, 0x0a, 0xb1]);
/** Ghép lúc chạy để bộ quét khoá của repo không báo. */
const KEY = ['ghp', '_', 'A1b2C3d4E5'.repeat(4)].join('');

let root = '';
let drafts: Drafts;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-dinh-kem-'));
  let n = 0;
  drafts = createDrafts({ dir: path.join(root, 'd'), newId: () => `01JF${String(++n).padStart(22, '0')}`, onError: () => {} });
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
const add = (name: string, data: Uint8Array, encoding?: TextEncoding) => drafts.add({ name, data, encoding });
const kept = (id: string) => fs.readFileSync(drafts.get(id)?.file ?? '', 'utf8');
const reason = (name: string, data: Uint8Array, encoding?: TextEncoding) => {
  try {
    return add(name, data, encoding).kind;
  } catch (err) {
    return (err as ApiFailure).error.reason;
  }
};

describe('AC-18-05: bảng mã', () => {
  it('Shift-JIS, UTF-16 hai chiều, UTF-8, có hay không có dấu đầu file → đúng chữ, lưu bằng UTF-8, không giữ dấu đầu file', () => {
    const csv = 'tên,số\r\nBình,1\r\n';
    const cases: [string, Uint8Array, TextEncoding, string][] = [
      ['ghi-chu.txt', SJIS, 'shift_jis', '日本語テスト\r\nｱ'],
      ['data.csv', utf16(csv), 'utf-16le', csv], ['b.csv', utf16(csv, true), 'utf-16be', csv],
      ['c.csv', utf16(csv, false, false), 'utf-16le', csv], ['d.csv', utf16(csv, true, false), 'utf-16be', csv],
      ['e.md', bytes(csv), 'utf-8', csv], ['e2.md', bytes('café'), 'utf-8', 'café'], ['f.md', bytes(`\ufeff${csv}`), 'utf-8', csv],
    ];
    for (const [name, data, encoding, text] of cases) {
      const a = add(name, data);
      expect(AttachmentSchema.parse(a), name).toMatchObject({ kind: 'text', encoding, masked: 0, chars: text.length, bytes: Buffer.byteLength(text) });
      expect(kept(a.id), name).toBe(text);
    }
  });

  it('không bảng mã nào đọc được → báo để chọn; đã chọn thì nhận, chỗ sai và byte 0 thành ký tự lỗi', () => {
    const broken = new Uint8Array([0x61, 0xff, 0xa0, 0xfd, 0x62]);
    expect(reason('a.txt', broken)).toBe('unreadable_text');
    expect(kept(add('a.txt', broken, 'utf-8').id)).toBe('a\ufffd\ufffd\ufffdb');
    expect(add('a.txt', SJIS, 'shift_jis')).toMatchObject({ encoding: 'shift_jis', chars: 9 });
    expect(kept(add('a.csv', utf16('a\0b'), 'utf-16le').id)).toBe('a\ufffdb');
  });

  it('không phải file chữ → từ chối theo nội dung, kể cả khi đã chọn bảng mã; `.env` không nhận', () => {
    const pdf = bytes('%PDF-1.7\nxx');
    for (const [name, data] of [['a.txt', pdf], ['a.csv', new Uint8Array([0x50, 0x4b, 3, 4, 20, 0])], ['a.txt', new Uint8Array([1, 0, 2, 0, 0, 9, 9])]] as const) expect(reason(name, data), name).toBe('unsupported_type');
    expect(reason('a.txt', pdf, 'utf-8')).toBe('unsupported_type');
    expect(reason('.env', bytes('A=1'))).toBe('sensitive_name');
    expect(reason('a.txt', bytes('\ufeff'))).toBe('empty_file');
  });

  it('byte 0 mà bảng mã đã chọn không phải UTF-16 → file nhị phân, không nhận; chọn đúng UTF-16 thì nhận', () => {
    const data = utf16('ab', false, false);
    expect((['utf-8', 'shift_jis', 'utf-16le'] as const).map((e) => reason('a.csv', data, e))).toEqual(['unsupported_type', 'unsupported_type', 'text']);
  });

  it('đoán UTF-16: dãy số 16 bit cũng có byte 0 ở một phía, nhưng đầy ký tự điều khiển → không phải chữ; có dấu đầu file thì không đoán', () => {
    const numbers = String.fromCharCode(...Array.from({ length: 200 }, (_, i) => (i % 60) + 1));
    expect([reason('a.txt', utf16(numbers, false, false)), reason('a.txt', utf16(numbers, true, false))]).toEqual(['unsupported_type', 'unsupported_type']);
    expect(reason('a.txt', utf16(numbers))).toBe('text');
    // Nhật ký có mã màu của terminal: ít ký tự điều khiển, vẫn là chữ.
    expect(reason('a.log', utf16('\x1b[32mđã chạy xong bước kiểm tra mã nguồn\x1b[0m\r\n', false, false))).toBe('text');
  });

  it('AC-18-04: tên ảnh mà nội dung là chữ → không nhận như file chữ; ảnh thật mang tên .txt vẫn là ảnh', () => {
    expect([reason('anh.png', bytes('<svg/>')), reason('anh.JPG', bytes('Not found')), reason('hinh.SVG', bytes('<svg/>')), reason('svg.txt', bytes('<svg/>'))]).toEqual(['unsupported_type', 'unsupported_type', 'unsupported_type', 'text']);
    expect(reason('a.txt', png(3, 3))).toBe('image');
  });
});

describe('AC-18-07: che khoá lúc nhận', () => {
  it('file trên đĩa là bản đã che, đếm đúng số chỗ; chuỗi gốc không còn ở thư mục nháp hay ở phần mô tả; mọi bảng mã như nhau', () => {
    const text = `đầu\ntoken: ${KEY}\nhttps://an:matkhau@may.example/x\ncuối`;
    for (const data of [bytes(text), utf16(text)]) {
      const a = add('log.txt', data);
      expect(a).toMatchObject({ masked: 2 });
      expect(kept(a.id)).toContain('[REDACTED]');
      const all = fs.readdirSync(path.join(root, 'd')).map((f) => fs.readFileSync(path.join(root, 'd', f), 'latin1')).join('') + JSON.stringify(a);
      expect([all.includes(KEY), all.includes('matkhau')]).toEqual([false, false]);
      expect(a.bytes).toBe(Buffer.byteLength(kept(a.id)));
    }
  });

  it('chữ `[REDACTED]` có sẵn trong file không bị tính là đã che', () => {
    expect(readText(bytes('a [REDACTED] b'))).toMatchObject({ masked: 0 });
    expect(readText(bytes(`a [REDACTED] b ${KEY}`))).toMatchObject({ masked: 1 });
  });
});
