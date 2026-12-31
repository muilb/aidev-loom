// Liệt kê gitdir của submodule và đọc file trỏ (02 §6.4, F10 R2b), không chạy git.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ModuleDirsError, gitDirsUnder, gitfileTarget, isGitDir, listGitDirs, readPointer } from '../src/module-dirs.ts';
import { tmp, write } from './helpers.ts';

const top = (): string => fs.realpathSync.native(tmp('gitdir '));
/** Tạo gitdir tối thiểu ở các đường dẫn `rels` (dấu `/`). */
const make = (root: string, ...rels: string[]): void => write(root, Object.fromEntries(rels.map((r) => [`${r}/HEAD`, 'ref: refs/heads/main\n'])));
const names = (root: string): [string, string][] => listGitDirs(path.join(root, 'modules')).map((g) => [path.relative(root, g.path), path.relative(root, g.parent)].map((p) => p.replaceAll('\\', '/')) as [string, string]).sort();

describe('listGitDirs', () => {
  it('tên có `/`, submodule lồng, thư mục mang tên đặc biệt: đủ mọi gitdir, kèm gitdir cha', () => {
    const root = top();
    make(root, 'modules/a', 'modules/libs/b', 'modules/a/modules/x/y', 'modules/a/modules/x/y/modules/z', 'modules/objects', 'modules/refs/info', 'modules/HEAD/c', 'modules/hooks/logs', 'modules/v/HEAD', 'modules/v/w');
    expect(names(root)).toEqual([
      ['modules/HEAD/c', ''], ['modules/a', ''], ['modules/a/modules/x/y', 'modules/a'], ['modules/a/modules/x/y/modules/z', 'modules/a/modules/x/y'],
      ['modules/hooks/logs', ''], ['modules/libs/b', ''], ['modules/objects', ''], ['modules/refs/info', ''], ['modules/v/HEAD', ''], ['modules/v/w', ''],
    ]);
  });

  it('trong một gitdir chỉ `modules/` chứa gitdir khác; ref tên HEAD không phải gitdir', () => {
    const root = top();
    make(root, 'modules/a', 'modules/a/objects/x', 'modules/a/info/x', 'modules/a/refs/remotes/origin', 'modules/a/worktrees/w');
    expect(names(root)).toEqual([['modules/a', '']]);
  });

  it('không có modules/ → rỗng; không đi qua link (modules/ hay thư mục con)', () => {
    const root = top();
    expect(listGitDirs(path.join(root, 'modules'))).toEqual([]);
    const other = top();
    make(other, 'g');
    make(root, 'modules/a');
    fs.symlinkSync(other, path.join(root, 'modules', 'link'), 'junction');
    fs.symlinkSync(other, path.join(root, 'modules', 'a', 'modules'), 'junction');
    expect(names(root)).toEqual([['modules/a', '']]);
    fs.symlinkSync(path.join(root, 'modules'), path.join(other, 'modules'), 'junction');
    expect(listGitDirs(path.join(other, 'modules'))).toEqual([]);
  });

  it('quá trần độ sâu hay số lượng → lỗi, không cắt bớt', () => {
    const root = top();
    make(root, ...Array.from({ length: 5 }, (_, i) => `modules/d${i}/g`), 'modules/s/a/b/c/g');
    const list = (limits: { depth: number; dirs: number }) => listGitDirs(path.join(root, 'modules'), limits);
    expect(list({ depth: 4, dirs: 10 })).toHaveLength(6);
    expect(() => list({ depth: 3, dirs: 10 })).toThrow(ModuleDirsError);
    expect(() => list({ depth: 4, dirs: 9 })).toThrow(ModuleDirsError);
    const deep = top();
    make(deep, `modules/${Array.from({ length: 70 }, () => 'n').join('/')}`);
    expect(() => listGitDirs(path.join(deep, 'modules'))).toThrow('cấp thư mục');
  });

  it('thư mục không đọc được → lỗi', (ctx) => {
    const root = top();
    make(root, 'modules/x/g');
    const dir = path.join(root, 'modules', 'x');
    fs.chmodSync(dir, 0);
    try {
      let denied = false;
      try {
        fs.readdirSync(dir);
      } catch {
        denied = true;
      }
      // Windows và root bỏ qua quyền thư mục.
      if (!denied) return ctx.skip('máy này không chặn được bằng quyền thư mục');
      expect(() => listGitDirs(path.join(root, 'modules'))).toThrow(ModuleDirsError);
    } finally {
      fs.chmodSync(dir, 0o755);
    }
  });

  it('gitDirsUnder: nhiều gốc chồng nhau → mỗi gitdir một lần; isGitDir cần HEAD là file hay link', () => {
    const root = top();
    make(root, 'modules/a', 'modules/a/modules/b');
    expect(gitDirsUnder([path.join(root, 'modules'), path.join(root, 'modules', 'a', 'modules')])).toEqual([path.join(root, 'modules', 'a'), path.join(root, 'modules', 'a', 'modules', 'b')]);
    expect([isGitDir(path.join(root, 'modules', 'a')), isGitDir(path.join(root, 'modules')), isGitDir(path.join(root, 'không có'))]).toEqual([true, false, false]);
  });
});

describe('file trỏ: hiểu đúng như git', () => {
  it('một dòng, có hay không xuống dòng ở cuối; nhiều dòng, thiếu tiền tố, rỗng, quá dài, không phải file → null', () => {
    const root = top();
    make(root, 'g');
    const g = path.join(root, 'g');
    const read = (text: string): string | null => {
      write(root, { 'w/.git': text });
      return gitfileTarget(path.join(root, 'w'));
    };
    for (const ok of ['gitdir: ../g', 'gitdir: ../g\n', 'gitdir: ../g\r\n\n', `gitdir: ${g}\n`]) expect(read(ok), ok).toBe(g);
    for (const bad of ['gitdir: ../g\n/x\n', 'gitdir: ../g\r/x', 'gitdir:../g\n', ' gitdir: ../g\n', 'gitdir: ', 'gitdir: \n', '', 'gitdir: ../không-có\n', `gitdir: ${'./'.repeat(3000)}../g`]) expect(read(bad), bad.slice(0, 40)).toBeNull();
    fs.rmSync(path.join(root, 'w', '.git'));
    expect(gitfileTarget(path.join(root, 'w'))).toBeNull();
    fs.mkdirSync(path.join(root, 'w', '.git'));
    expect(gitfileTarget(path.join(root, 'w'))).toBeNull();
    write(root, { commondir: '../\n' });
    expect(readPointer(path.join(root, 'commondir'), g)).toBe(root);
  });

  it.runIf(process.platform !== 'win32')('`..` sau một link đi theo đích của link, không gộp trên chữ', () => {
    const root = top();
    make(root, 'g', 'khác/g');
    fs.mkdirSync(path.join(root, 'khác', 'sâu'));
    fs.symlinkSync(path.join(root, 'khác', 'sâu'), path.join(root, 'link'));
    write(root, { 'w/.git': 'gitdir: ../link/../g\n' });
    expect(gitfileTarget(path.join(root, 'w'))).toBe(path.join(root, 'khác', 'g'));
    write(root, { 'w/.git': `gitdir: ${path.join(root, 'g')}\n` });
    fs.symlinkSync(path.join(root, 'w', '.git'), path.join(root, '.git'));
    expect(gitfileTarget(root)).toBeNull();
  });
});
