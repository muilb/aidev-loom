import { expect, it } from 'vitest';
import { shortenLocalPaths } from '../src/index.ts';

const SESSION = '01JF0000000000000000000001';

it.each([
  ['C:\\Users\\mui\\.aidev\\worktrees\\p\\a.ts', '~\\.aidev\\worktrees\\p\\a.ts'],
  ['Lỗi ở C:/Users/mui/du-an/a.ts:3, xem lại', 'Lỗi ở ~/du-an/a.ts:3, xem lại'],
  ['"C:\\\\Users\\\\mui\\\\a.ts"', '"~\\\\a.ts"'],
  ['`/c/Users/mui/a.ts` và /mnt/c/Users/mui/b.ts', '`~/a.ts` và ~/b.ts'],
  ['c:\\users\\Lê_An.2\\a.ts', '~\\a.ts'],
  ['file:///C:/Users/mui/a.ts', 'file:///~/a.ts'],
  ['Thư mục C:\\Users\\mui rồi tới src/a.ts', 'Thư mục ~ rồi tới src/a.ts'],
  ['C:\\Users\\mui, D:\\Users\\an', '~, ~'],
  ['So C:\\Users\\mui và src\\a.ts', 'So ~ và src\\a.ts'],
  ['C:\\Users\\mui Sau Src\\a.ts', '~ Sau Src\\a.ts'],
  ['[C:\\Users\\mui]. **C:\\Users\\mui**. Ở C:\\Users\\mui. Xong', '[~]. **~**. Ở ~. Xong'],
  ['C:\\Users\\Le An\\a.ts', '~ An\\a.ts'],
])('thư mục người dùng: %s', (text, expected) => {
  expect(shortenLocalPaths(text)).toBe(expected);
});

it.each([
  [`C:\\Users\\mui\\.aidev\\worktrees\\${SESSION}\\src\\gio.ts:12`, 'src\\gio.ts:12'],
  [`D:/du-lieu/aidev/worktrees/${SESSION}/src/gio.ts`, 'src/gio.ts'],
  [`Chép C:\\tam sang D:\\aidev\\worktrees\\${SESSION}\\a.ts`, 'Chép C:\\tam sang a.ts'],
  [`(/d/worktrees/${SESSION}/a.ts)`, '(a.ts)'],
  [`chạy ở C:\\\\aidev\\\\worktrees\\\\${SESSION}\\\\a.ts`, 'chạy ở a.ts'],
  [`chạy ở D:\\aidev\\worktrees\\${SESSION}`, 'chạy ở .'],
])('worktree của session: %s', (text, expected) => {
  expect(shortenLocalPaths(text)).toBe(expected);
});

it.each(['src/Users/mui/a.ts', '/Users/list', '/home/index', 'https://a.example/c/Users/x', 'D:\\aidev\\worktrees\\nhanh-moi\\a.ts', 'C:\\Windows\\a.dll', 'tỉ lệ 1:2', `Chép C:\\tam sang aidev\\worktrees\\${SESSION}\\a.ts`])('để nguyên: %s', (text) => {
  expect(shortenLocalPaths(text)).toBe(text);
});

it('rút gọn hai lần không đổi thêm, và chữ dài không làm chậm', () => {
  const once = shortenLocalPaths(`C:\\Users\\mui\\a D:\\x\\worktrees\\${SESSION}\\b`);
  expect(once).toBe('~\\a b');
  expect(shortenLocalPaths(once)).toBe(once);
  const started = Date.now();
  for (const text of ['C:\\a b c '.repeat(6000), 'C:/' + 'a b/'.repeat(15_000), 'C:\\Users\\' + 'a '.repeat(30_000), '/c/'.repeat(20_000)]) shortenLocalPaths(text);
  expect(Date.now() - started).toBeLessThan(1000);
});
