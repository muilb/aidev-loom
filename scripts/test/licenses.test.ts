// T-16-59: giấy phép của thư viện đi kèm bản cài app và bản cài trạm.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { bundledPackages, copyLicenses } from '../lib/licenses.ts';

let root: string;
beforeEach(() => void (root = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev license '))));
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

function lib(dir: string, name: string, files: Record<string, string>): { dir: string } {
  const abs = path.join(root, dir);
  fs.mkdirSync(abs, { recursive: true });
  for (const [f, text] of Object.entries({ 'package.json': JSON.stringify({ name, version: '1.0.0' }), ...files })) fs.writeFileSync(path.join(abs, f), text);
  return { dir: abs };
}
const out = () => path.join(root, 'licenses');
const read = (f: string) => fs.readFileSync(path.join(out(), f), 'utf8');

it('T-16-59: lấy đúng thư mục gói từ đường dẫn của esbuild và Vite, mỗi gói một lần, bỏ file của mình', () => {
  const abs = path.resolve(root, 'node_modules/.pnpm/b@2/node_modules/@x/b');
  expect(bundledPackages([
    'packages/kernel/src/index.ts', 'node_modules/.pnpm/a@1/node_modules/a/index.js', 'node_modules/.pnpm/a@1/node_modules/a/lib/x.js',
    `\0${abs.replaceAll('\\', '/')}/index.js?commonjs-proxy`, `${abs}${path.sep}style.css`, '\0vite/preload-helper.js',
  ], root).map((p) => p.dir)).toEqual([path.resolve(root, 'node_modules/.pnpm/a@1/node_modules/a'), abs]);
});

it('T-16-59: gói có scope không đè nhau, nhận LICENSE.md, LICENCE, NOTICE; tên thay thế cho gói không kèm file', () => {
  const files = copyLicenses([
    lib('a', '@a/core', { LICENSE: 'của a' }), lib('b', '@b/core', { 'LICENSE.md': 'của b', NOTICE: 'ghi chú b' }),
    lib('c', 'c', { LICENCE: 'của c' }), { ...lib('d', '@d/sdk', { LICENSE: 'của d' }), name: '@d/cli' },
  ], out());
  expect(files).toEqual(['a-core.txt', 'b-core.txt', 'c.txt', 'd-cli.txt']);
  expect(fs.readdirSync(out()).sort()).toEqual(files);
  expect([read('a-core.txt'), read('b-core.txt')]).toEqual(['của a\n', 'của b\n\nghi chú b\n']);
});

it('T-16-59: hai phiên bản của một thư viện → giữ cả hai giấy phép; giống nhau thì một lần', () => {
  copyLicenses([lib('1', 'x', { LICENSE: '© 2020' }), lib('2', 'x', { LICENSE: '© 2024' }), lib('3', 'x', { LICENSE: '© 2024' })], out());
  expect([read('x.txt').split('© 2020').length, read('x.txt').split('© 2024').length]).toEqual([2, 2]);
});

it('T-16-59: thiếu file giấy phép hoặc file rỗng → ném lỗi nêu đủ tên, không ghi gì', () => {
  const sources = [lib('ok', 'ok', { LICENSE: 'x' }), lib('thieu', 'thieu', { 'README.md': 'x' }), lib('rong', '@r/rong', { LICENSE: ' \n' })];
  expect(() => copyLicenses(sources, out())).toThrow('thư viện không có file giấy phép: thieu 1.0.0, @r/rong 1.0.0');
  expect(fs.existsSync(out())).toBe(false);
});

it('T-16-59: thư viện không kèm file dùng giấy phép của gói cùng tác giả, cùng loại; khác tác giả thì vẫn là thiếu', () => {
  const pkg = (name: string, author: string) => ({ 'package.json': JSON.stringify({ name, author, license: 'MIT' }) });
  const bar = lib('bar', 'x-bar', pkg('x-bar', 'An'));
  const x = lib('x', 'x', { ...pkg('x', 'An'), LICENSE: '© An' });
  expect(copyLicenses([bar, x], out(), { 'x-bar': 'x' })).toEqual(['x-bar.txt', 'x.txt']);
  expect(read('x-bar.txt')).toBe('© An\n');
  const other = lib('khac', 'x', { ...pkg('x', 'Bình'), LICENSE: '© Bình' });
  expect(() => copyLicenses([bar, other], out(), { 'x-bar': 'x' })).toThrow('x-bar');
  expect(() => copyLicenses([bar, x], out())).toThrow('x-bar');
});
