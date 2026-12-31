// T-05-22 (F05 R8): ghi file của người dùng vào thư mục trên ổ máy: chỉ tạo mới, ghi cả nhóm hoặc không ghi gì, ở đúng trong thư mục.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { localDir, pathInside, removeFile, UnsafePathError, writeFiles } from '../src/safe-files.ts';
import { tempHome } from './helpers.ts';

const data = (s: string) => Buffer.from(s);
const read = (root: string, f: string) => fs.readFileSync(path.join(root, f), 'utf8');
/** Mọi file dưới `root`, kể cả file tạm còn sót. */
const all = (root: string) => fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => !e.isDirectory()).map((e) => e.name).sort();
const link = (target: string, at: string) => fs.symlinkSync(target, at, 'junction');
afterEach(() => vi.restoreAllMocks());

describe('engine-host: safe-files (T-05-22)', () => {
  it('F05 R8: chỉ nhận thư mục có đường dẫn đầy đủ trên ổ máy', () => {
    const dir = tempHome();
    expect(localDir(dir)).toBe(fs.realpathSync.native(dir));
    for (const bad of ['workflows', './x', '', '//may/chung', ...(process.platform === 'win32' ? ['\\\\may\\chung', '\\\\?\\C:\\x', '\\\\.\\C:\\x', '\\x', 'C:x'] : [])]) expect(() => localDir(bad), bad).toThrow(UnsafePathError);
    fs.writeFileSync(path.join(dir, 'f'), '');
    expect(() => localDir(path.join(dir, 'f'))).toThrow(UnsafePathError);
  });

  it('F05 R8: tên ra ngoài thư mục, tên thiết bị → từ chối', () => {
    const root = localDir(tempHome());
    for (const bad of ['../a', 'a/../../b', '', 'a//b', 'nul', 'prompts/con.md', 'a.md:x']) expect(() => pathInside(root, bad), bad).toThrow(UnsafePathError);
  });

  it('F05 R8: tạo mới không đè file đã có; giống hệt thì coi như xong; không để lại file tạm', () => {
    const root = localDir(tempHome());
    expect(writeFiles(root, [{ path: 'prompts/a.md', data: data('A'), replace: false }, { path: 'w.yaml', data: data('W'), replace: false }])).toBeNull();
    expect([read(root, 'prompts/a.md'), read(root, 'w.yaml')]).toEqual(['A', 'W']);
    // Có một file không được đè thì không file nào được ghi.
    expect(writeFiles(root, [{ path: 'prompts/moi.md', data: data('x'), replace: false }, { path: 'prompts/a.md', data: data('khác'), replace: false }])).toEqual({ exists: 'prompts/a.md' });
    expect(writeFiles(root, [{ path: 'prompts/a.md', data: data('A'), replace: false }, { path: 'w.yaml', data: data('W2'), replace: true }])).toBeNull();
    expect(all(root)).toEqual(['a.md', 'w.yaml']);
    expect([read(root, 'prompts/a.md'), read(root, 'w.yaml')]).toEqual(['A', 'W2']);
  });

  it('F05 R8: file đổi hay mất sau khi so mã băm → không ghi file nào', () => {
    const root = localDir(tempHome());
    writeFiles(root, [{ path: 'a.md', data: data('A'), replace: false }, { path: 'w.yaml', data: data('W'), replace: false }]);
    const next = [{ path: 'a.md', data: data('A2'), replace: true, opened: 'A' }, { path: 'w.yaml', data: data('W2'), replace: true, opened: 'W' }];
    fs.writeFileSync(path.join(root, 'w.yaml'), 'sửa ngoài app');
    expect(writeFiles(root, next)).toEqual({ changed: 'w.yaml' });
    expect([read(root, 'a.md'), read(root, 'w.yaml')]).toEqual(['A', 'sửa ngoài app']);
    fs.rmSync(path.join(root, 'w.yaml'));
    expect(writeFiles(root, next)).toEqual({ changed: 'w.yaml' });
    expect(all(root)).toEqual(['a.md']);
    fs.writeFileSync(path.join(root, 'w.yaml'), 'W');
    expect(writeFiles(root, next)).toBeNull();
    expect([read(root, 'a.md'), read(root, 'w.yaml')]).toEqual(['A2', 'W2']);
  });

  it('F05 R8: không ghi, không xoá qua liên kết thư mục', () => {
    const root = localDir(tempHome());
    const other = tempHome();
    fs.writeFileSync(path.join(other, 'a.md'), 'ngoài');
    link(other, path.join(root, 'prompts'));
    expect(() => writeFiles(root, [{ path: 'prompts/moi.md', data: data('x'), replace: true }])).toThrow(UnsafePathError);
    expect(() => removeFile(root, 'prompts/a.md')).toThrow(UnsafePathError);
    expect(all(other)).toEqual(['a.md']);
    // Chính tên file là liên kết: không phải file thường.
    link(other, path.join(root, 'w.yaml'));
    expect(writeFiles(root, [{ path: 'w.yaml', data: data('x'), replace: true }])).toEqual({ exists: 'w.yaml' });
  });

  it.skipIf(process.platform !== 'win32')('F05 R8 (T-05-38): tên trỏ tới file có tên thật khác thì không ghi, không xoá; chỉ khác hoa thường thì được', () => {
    const root = localDir(tempHome());
    writeFiles(root, [{ path: 'prompts/Mot-file-dai.md', data: data('A'), replace: false }]);
    const real = fs.realpathSync.native;
    // Như tên ngắn 8.3: ổ không bật tên ngắn thì không dựng được file thật.
    vi.spyOn(fs.realpathSync, 'native').mockImplementation(((p: string) => real(p).replace('Mot-file-dai.md', 'w.yaml')) as typeof fs.realpathSync.native);
    expect(() => writeFiles(root, [{ path: 'prompts/Mot-file-dai.md', data: data('B'), replace: true }])).toThrow(UnsafePathError);
    expect(() => removeFile(root, 'prompts/Mot-file-dai.md')).toThrow(UnsafePathError);
    vi.restoreAllMocks();
    expect(read(root, 'prompts/Mot-file-dai.md')).toBe('A');
    expect(writeFiles(root, [{ path: 'Prompts/mot-FILE-dai.md', data: data('B'), replace: true }])).toBeNull();
    expect(read(root, 'prompts/Mot-file-dai.md')).toBe('B');
  });

  it('F05 R8: hỏng ở file sau → file trước trở lại như cũ, file vừa tạo bị gỡ', () => {
    const root = localDir(tempHome());
    writeFiles(root, [{ path: 'a.md', data: data('cũ'), replace: false }, { path: 'w.yaml', data: data('cũ'), replace: false }]);
    const rename = fs.renameSync;
    vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (String(to).endsWith('w.yaml')) throw Object.assign(new Error('đang bị khoá'), { code: 'EPERM' });
      rename(from, to);
    });
    const next = [{ path: 'a.md', data: data('mới'), replace: true }, { path: 'b.md', data: data('mới'), replace: false }, { path: 'w.yaml', data: data('mới'), replace: true }];
    expect(() => writeFiles(root, next)).toThrow('đang bị khoá');
    expect(all(root)).toEqual(['a.md', 'w.yaml']);
    expect(read(root, 'a.md')).toBe('cũ');
  });

  it('F05 R8: file xuất hiện đúng lúc đang tạo → không đè, gỡ phần đã ghi; ổ không có hard link vẫn chỉ tạo mới', () => {
    const root = localDir(tempHome());
    const items = [{ path: 'a.md', data: data('A'), replace: false }, { path: 'w.yaml', data: data('W'), replace: false }];
    const spy = vi.spyOn(fs, 'linkSync').mockImplementation((_tmp, dest) => {
      if (String(dest).endsWith('w.yaml')) fs.writeFileSync(dest, 'của người khác');
      throw Object.assign(new Error('không có hard link'), { code: 'ENOTSUP' });
    });
    expect(writeFiles(root, items)).toEqual({ exists: 'w.yaml' });
    expect(all(root)).toEqual(['w.yaml']);
    expect(read(root, 'w.yaml')).toBe('của người khác');
    spy.mockRestore();
  });
});
