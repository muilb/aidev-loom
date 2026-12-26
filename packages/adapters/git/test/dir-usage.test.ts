// `dirUsage` / `dirSize` (F10 R1d, R9; F12 R3d, T-12-32): một hàm đo dùng chung, có trần, không theo liên kết.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { dirSize, dirUsage } from '../src/index.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 });
});

function root(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev đo '));
  dirs.push(d);
  return d;
}

function write(file: string, bytes: number): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.alloc(bytes, 120));
}

const linkDir = (target: string, at: string) => fs.symlinkSync(target, at, process.platform === 'win32' ? 'junction' : 'dir');

describe('dirUsage (F12 R3d)', () => {
  it('cộng mọi file thường trong cây lồng nhau (nhiều hơn một lô lstat), đếm mục', async () => {
    const d = root();
    for (let i = 0; i < 150; i++) write(path.join(d, `d${i % 4}`, 'x', `f${i}.txt`), 10);
    const u = await dirUsage(d);
    expect(u).toEqual({ bytes: 1500, files: 150, entries: 150 + 4 + 4, complete: true, exists: true });
    expect(await dirSize(d)).toBe(1500);
  });

  it('không theo symlink / junction (thư mục và file); gốc là liên kết → không đo, `complete: false`', async () => {
    const d = root();
    const out = root();
    write(path.join(out, 'big.bin'), 10_000);
    write(path.join(d, 'a.txt'), 5);
    linkDir(out, path.join(d, 'link'));
    if (process.platform !== 'win32') fs.symlinkSync(path.join(out, 'big.bin'), path.join(d, 'f-link'));
    expect(await dirUsage(d)).toMatchObject({ bytes: 5, files: 1, complete: true });
    const linked = path.join(d, 'link');
    expect(await dirUsage(linked)).toMatchObject({ bytes: 0, exists: false, complete: false });
    expect(await dirSize(linked)).toBe(0);
  });

  it('thiếu thư mục: không ném, mọi số 0, `complete: true`; `dirSize` (strict) vẫn ném như trước', async () => {
    const gone = path.join(root(), 'không có');
    expect(await dirUsage(gone)).toEqual({ bytes: 0, files: 0, entries: 0, complete: true, exists: false });
    await expect(dirSize(gone)).rejects.toThrow();
  });

  it('gốc là file: `dirUsage` không ném (`complete: false`); `dirSize` (strict) ném ENOTDIR', async () => {
    const file = path.join(root(), 'a.txt');
    write(file, 42);
    expect(await dirUsage(file)).toEqual({ bytes: 0, files: 0, entries: 0, complete: false, exists: false });
    await expect(dirSize(file)).rejects.toMatchObject({ code: 'ENOTDIR' });
  });

  it('trần số mục: dừng, các file đã đếm của thư mục dở vẫn được cộng', async () => {
    const d = root();
    for (let i = 0; i < 20; i++) write(path.join(d, `f${i}.txt`), 10);
    const u = await dirUsage(d, { maxEntries: 7 });
    expect(u).toMatchObject({ entries: 7, files: 7, bytes: 70, complete: false });
    expect(await dirUsage(d, { maxEntries: 0 })).toMatchObject({ bytes: 0, complete: false, exists: true });
  });

  it('mốc thời gian và signal: dừng, `complete: false`', async () => {
    const d = root();
    for (let i = 0; i < 5; i++) write(path.join(d, `s${i}`, 'f.txt'), 10);
    expect(await dirUsage(d, { deadline: 0, clock: () => 1 })).toMatchObject({ bytes: 0, complete: false });
    const ac = new AbortController();
    ac.abort();
    expect(await dirUsage(d, { signal: ac.signal })).toMatchObject({ bytes: 0, complete: false });
  });
});
