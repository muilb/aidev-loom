// CSS của mọi trang có mặt cùng lúc từ khi các trang được tải sẵn (T-16-63), và ở đâu cũng áp dụng: hai trang đặt trùng tên lớp thì trang
// nạp sau đổi hình dạng của trang kia. Kiểu dùng chung nằm ở `theme/`, `components/`.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { walk } from '../lib/files.ts';

const SCREENS = fileURLToPath(new URL('../../apps/ui/src/screens/', import.meta.url));

/** Các lớp mà file đặt kiểu cho chính nó, không qua lớp nào khác: `.a`, `.a:hover`, `.a[data-x]`. `.a .b`, `.a.b` chỉ có tác dụng trong `.a`. */
function ownClasses(css: string): string[] {
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{};]+)\{/g);
  return [...rules].flatMap(([, list = '']) => list.split(/,(?![^(]*\))/)).flatMap((s) => /^\.([\w-]+)(?:::?[\w-]+(?:\([^)]*\))?|\[[^\]]*\])*$/.exec(s.trim())?.[1] ?? []);
}

/** Lớp → các trang (thư mục ngay dưới `screens/`) cùng đặt kiểu cho nó. */
function sharedClasses(files: ReadonlyMap<string, string>): Record<string, string[]> {
  const pages = new Map<string, Set<string>>();
  for (const [file, css] of files) {
    for (const name of ownClasses(css)) pages.set(name, (pages.get(name) ?? new Set()).add(file.split('/')[0] ?? ''));
  }
  return Object.fromEntries([...pages].filter(([, p]) => p.size > 1).map(([name, p]) => [name, [...p].sort()]));
}

it('nhận ra lớp trùng giữa hai trang; cùng trang, hoặc nằm trong lớp khác thì không tính', () => {
  const files = new Map([
    ['a/x.css', '/* .z {} */ .st { gap: 0 }\n@media (width > 1px) { .m:hover, .n { gap: 0 } }\n.a .in { gap: 0 }'],
    ['a/y/z.css', '.st { gap: 1px }'],
    ['b/x.css', ".m[data-x='1'], .b :is(.n, .st) { gap: 0 } .b .in, .z { gap: 0 }"],
  ]);
  expect(sharedClasses(files)).toEqual({ m: ['a', 'b'] });
});

it('không hai trang nào đặt kiểu cho cùng một tên lớp', () => {
  const files = walk(SCREENS).filter((f) => f.endsWith('.css'));
  expect(new Set(files.map((f) => f.split('/')[0])).size).toBeGreaterThan(5);
  expect(sharedClasses(new Map(files.map((f) => [f, fs.readFileSync(path.join(SCREENS, f), 'utf8')])))).toEqual({});
});
