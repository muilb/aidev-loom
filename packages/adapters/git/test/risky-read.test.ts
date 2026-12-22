// Đọc khoá nguy hiểm theo lô và nhớ theo nội dung (F10 R2b): kết quả phải như đọc từng file bằng git; gói mục ảnh chụp.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { GitConfigFileSnapshot } from '@aidev/contracts';
import { GIT_CONFIG_SNAPSHOT_LIMITS, GitConfigSnapshotSchema } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { type GitClient, isApplied, isPacked, markApplied, packFiles, unpackFiles } from '../src/index.ts';
import { readRisky, warmRisky } from '../src/risky-read.ts';
import { makeKit, tmp } from './helpers.ts';

const { git } = makeKit();
function counting(): { g: GitClient; calls: () => number } {
  let n = 0;
  return { g: { ...git, run: (cwd, args, o) => (n++, git.run(cwd, args, o)) }, calls: () => n };
}
const UNREADABLE = { '': ['(không đọc được)'] };

describe('readRisky, warmRisky', () => {
  it('một process cho nhiều file, lần sau không chạy git; nội dung đổi thì đọc lại', async () => {
    const dir = tmp('risky ');
    // Trong file cấu hình git `\` là ký tự thoát: đường dẫn viết bằng `/`. `at` làm nội dung khác với mọi lần chạy khác.
    const at = dir.replace(/\\/g, '/');
    const files = Array.from({ length: 6 }, (_, i) => path.join(dir, `c${i}`));
    for (const [i, f] of files.entries()) fs.writeFileSync(f, `[alias]\n\ta${i} = "x ${at}"\n[user]\n\tname = u\n[filter "tên ${i}"]\n\tclean = c\n\tclean = d`);
    const c = counting();
    await warmRisky(c.g, [...files, path.join(dir, 'không có'), dir]);
    expect(c.calls()).toBe(1);
    for (const [i, f] of files.entries()) expect(await readRisky(c.g, f)).toEqual({ [`alias.a${i}`]: [`x ${at}`], [`filter.tên ${i}.clean`]: ['c', 'd'] });
    expect(c.calls()).toBe(1);
    fs.writeFileSync(files[0] ?? '', '[core]\n\tpager = p\n');
    expect(await readRisky(c.g, files[0] ?? '')).toEqual({ 'core.pager': ['p'] });
    expect(c.calls()).toBe(2);
    expect(await readRisky(c.g, path.join(dir, 'không có'))).toBeNull();
  });

  it('không theo include, dù đọc từ file hay theo lô', async () => {
    const dir = tmp('risky include ');
    fs.writeFileSync(path.join(dir, 'inc'), '[core]\n\tpager = từ-include\n');
    const own = path.join(dir, 'c');
    fs.writeFileSync(own, `[include]\n\tpath = ${path.join(dir, 'inc').replace(/\\/g, '/')}\n`);
    expect(Object.keys((await readRisky(git, own)) ?? {})).toEqual(['include.path']);
  });

  it.each([
    ['cú pháp hỏng', '[core\n\tpager = x\n', UNREADABLE],
    ['khoá đứng trước mọi section', 'end = 1\npager = x\n[core]\n\teditor = e\n', { 'core.editor': ['e'] }],
    ['dòng cuối nối tiếp', '[core]\n\tpager = x\\', { 'core.pager': ['x'] }],
    ['khoá trùng tên dấu ngăn, dòng cuối nối tiếp', 'end\n[core]\n\tpager = x\\', { 'core.pager': ['x'] }],
    ['ngoặc kép không đóng', '[core]\n\tpager = "x\n', UNREADABLE],
    ['chú thích ở cuối, không xuống dòng', '[core]\n\tpager = x # [alias] a = b', { 'core.pager': ['x'] }],
  ])('INV-07: một file %s trong lô → từng file vẫn đọc đúng như đọc riêng', async (_name, text, expected) => {
    const dir = tmp('risky lạ ');
    const files = ['a', 'b', 'c'].map((n) => path.join(dir, n));
    // Ở giữa và ở cuối lô.
    for (const odd of [1, 2]) {
      for (const f of files) fs.writeFileSync(f, `[alias]\n\tx = "${odd} ${f.replace(/\\/g, '/')}"\n`);
      const at = files[odd] ?? '';
      fs.writeFileSync(at, `# ${odd}\n${text}`);
      await warmRisky(git, files);
      expect(await readRisky(git, at)).toEqual(expected);
      for (const f of files) if (f !== at) expect(await readRisky(git, f)).toEqual({ 'alias.x': [`${odd} ${f.replace(/\\/g, '/')}`] });
    }
  });

  it('nội dung không phải UTF-8, thư mục thay file → như git đọc', async () => {
    const dir = tmp('risky byte ');
    const f = path.join(dir, 'c');
    fs.writeFileSync(f, Buffer.concat([Buffer.from('[core]\n\tpager = "x'), Buffer.from([0xff]), Buffer.from('"\n')]));
    expect(Object.keys((await readRisky(git, f)) ?? {})).toEqual(['core.pager']);
    fs.mkdirSync(path.join(dir, 'd'));
    expect(await readRisky(git, path.join(dir, 'd'))).toEqual(UNREADABLE);
  });
});

describe.runIf(process.platform !== 'win32')('file cấu hình không phải file thường', () => {
  it('pipe → không đọc được ngay, không treo; link tới file thường và /dev/null vẫn đọc', async () => {
    const dir = tmp('risky pipe ');
    const pipe = path.join(dir, 'p');
    execFileSync('mkfifo', [pipe]);
    const c = counting();
    await warmRisky(c.g, [pipe, pipe]);
    expect(await readRisky(c.g, pipe)).toEqual(UNREADABLE);
    expect(c.calls()).toBe(0);
    fs.writeFileSync(path.join(dir, 'c'), '[core]\n\tpager = x\n');
    fs.symlinkSync(path.join(dir, 'c'), path.join(dir, 'l'));
    expect(await readRisky(git, path.join(dir, 'l'))).toEqual({ 'core.pager': ['x'] });
    expect(await readRisky(git, os.devNull)).toEqual({});
  });
});

describe('gói mục ảnh chụp', () => {
  const file = (i: number, extra = ''): GitConfigFileSnapshot => ({ path: `/r/.git/worktrees/w${i}/modules/tên/config`, scope: 'repo', exists: true, entries: { 'core.pager': [`p${i}${extra}`], 'info/attributes': ['', 'none'] } });

  it('hàng nghìn file vào vài mục hợp lệ theo contracts, mở ra đúng như cũ', () => {
    const files = Array.from({ length: 1200 }, (_, i) => file(i, i === 7 ? '\u{1F600}"\\\n'.repeat(1500) : ''));
    const packed = packFiles(files, '/r/.git/worktrees', 256) ?? [];
    expect(packed).toHaveLength(3);
    const snap = { worktree: '/w', salt: '0'.repeat(32), files: [file(0), ...packed], modulesDirs: [] };
    expect(GitConfigSnapshotSchema.parse(JSON.parse(JSON.stringify(snap)))).toEqual(snap);
    expect(unpackFiles(JSON.parse(JSON.stringify(snap.files)) as GitConfigFileSnapshot[])).toEqual(files);
    expect(snap.files.map(isPacked)).toEqual([false, true, true, true]);
  });

  it('dấu đã ghi: sống qua JSON, không lẫn với mục gói, không vượt trần kể cả khi ảnh chụp đã đầy', () => {
    const packed = packFiles([file(1), file(2)], '/x', 9) ?? [];
    for (const files of [[file(0), ...packed], Array.from({ length: GIT_CONFIG_SNAPSHOT_LIMITS.files }, (_, i) => file(i)), []]) {
      const snap = { worktree: '/w', salt: '0'.repeat(32), files, modulesDirs: [] };
      expect(isApplied(snap)).toBe(false);
      const marked = GitConfigSnapshotSchema.parse(JSON.parse(JSON.stringify(markApplied(snap))));
      expect([isApplied(marked), markApplied(marked)]).toEqual([true, marked]);
      expect(unpackFiles(marked.files)).toEqual(unpackFiles(files));
      expect(marked.files.filter((f) => !isPacked(f))).toEqual(files.filter((f) => !isPacked(f)).slice(0, GIT_CONFIG_SNAPSHOT_LIMITS.files - 1));
    }
  });

  it('không vừa (hết chỗ, quá lớn) → null; không có file → rỗng', () => {
    expect(packFiles([], '/x', 0)).toEqual([]);
    expect(packFiles([file(1)], '/x', 0)).toBeNull();
    expect(packFiles([file(1, 'x'.repeat(GIT_CONFIG_SNAPSHOT_LIMITS.value * GIT_CONFIG_SNAPSHOT_LIMITS.values))], '/x', 9)).toBeNull();
    expect(packFiles(Array.from({ length: 30 }, (_, i) => file(i, 'x'.repeat(40_000))), '/x', 9)).toBeNull();
  });
});
