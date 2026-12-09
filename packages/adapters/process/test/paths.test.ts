// S6 / NFR-08: chuẩn hoá đường dẫn — 8.3, junction, symlink (cần quyền), `\\?\`, khoảng trắng + Unicode.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { canonicalPath, cmdExePath, isInside, pathKey, stripLongPrefix } from '../src/index.ts';
import { tempDir } from './helpers.ts';

const win = process.platform === 'win32';

/** Tên 8.3 của thư mục qua cmd `%~sI` (= GetShortPathNameW). Rỗng nếu ổ đĩa tắt 8.3. */
function shortName(dir: string): string {
  const r = spawnSync(cmdExePath(process.env), ['/d', '/c', 'for %I in (.) do @echo %~sI'], { cwd: dir, encoding: 'utf8' });
  return r.stdout.trim();
}

function canSymlink(dir: string): boolean {
  try {
    fs.symlinkSync(dir, path.join(dir, 'probe-symlink'), 'dir');
    return true;
  } catch {
    return false;
  }
}

describe('stripLongPrefix', () => {
  it('bỏ \\\\?\\ và \\\\?\\UNC\\', () => {
    expect(stripLongPrefix('\\\\?\\C:\\a b\\c')).toBe('C:\\a b\\c');
    expect(stripLongPrefix('\\\\?\\UNC\\srv\\share\\x')).toBe('\\\\srv\\share\\x');
    expect(stripLongPrefix('C:\\x')).toBe('C:\\x');
  });
});

describe.runIf(win)('canonicalPath (realpath.native)', () => {
  const root = tempDir('s6 đường dẫn ');
  const target = path.join(root, 'đích 日本語');
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(target, 'a.txt'), 'x');
  const real = fs.realpathSync.native(target);

  it('tên 8.3 → tên dài (realpath bản JS thì không)', (ctx) => {
    const short = shortName(target);
    if (!short || short.toLowerCase() === target.toLowerCase()) {
      ctx.skip('ổ đĩa tắt tên 8.3 (fsutil 8dot3name) — không kiểm được');
      return;
    }
    expect(short).toMatch(/~\d/);
    expect(canonicalPath(short)).toBe(real);
    expect(fs.realpathSync(short)).not.toBe(real);
  });

  it('junction → đích thật; isInside nhận ra junction trỏ vào trong', () => {
    const junction = path.join(root, 'junc');
    fs.symlinkSync(target, junction, 'junction');
    expect(canonicalPath(path.join(junction, 'a.txt'))).toBe(path.join(real, 'a.txt'));
    expect(isInside(target, path.join(junction, 'a.txt'))).toBe(true);
    expect(isInside(path.join(root, 'khác'), path.join(junction, 'a.txt'))).toBe(false);
  });

  it('symlink thư mục (cần quyền — tự kiểm, skip có lý do)', (ctx) => {
    if (!canSymlink(root)) {
      ctx.skip('không có quyền tạo symlink (cần Developer Mode hoặc SeCreateSymbolicLinkPrivilege)');
      return;
    }
    const link = path.join(root, 'sym');
    fs.symlinkSync(target, link, 'dir');
    expect(canonicalPath(path.join(link, 'a.txt'))).toBe(path.join(real, 'a.txt'));
  });

  it('tiền tố \\\\?\\, sai hoa thường, `..`, phần đuôi chưa tồn tại', () => {
    expect(canonicalPath(`\\\\?\\${path.join(target, 'a.txt')}`)).toBe(path.join(real, 'a.txt'));
    expect(pathKey(path.join(target, 'A.TXT').toUpperCase())).toBe(path.join(real, 'a.txt').toLowerCase());
    expect(canonicalPath(path.join(target, 'chưa có', 'x.ts'))).toBe(path.join(real, 'chưa có', 'x.ts'));
    expect(isInside(target, path.join(target, '..', 'ra ngoài'))).toBe(false);
  });
});
