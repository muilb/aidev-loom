// Glob của `paths` (T-15-13; F15 R15, R21): so với cách hiểu bằng RegExp trên dữ liệu sinh ngẫu nhiên có hạt giống cố định.
import { describe, expect, it } from 'vitest';
import { fileIndex, globSegments, globWithin, GlobWorkError, Work } from '../src/path-glob.ts';

const plenty = () => new Work(1e9);
const within = (inner: string, outer: string, work = plenty()) => globWithin(globSegments(inner), globSegments(outer), work);
const matches = (glob: string, ...files: string[]) => fileIndex(files).matches(glob, plenty());

/** Bản tham chiếu: glob → RegExp trên đường dẫn có `/` ở cuối mỗi đoạn; `**` ở cuối cần ít nhất một đoạn. Chỉ dùng với mẫu ngắn. */
const reference = (glob: string): RegExp =>
  new RegExp(`^${glob.replace(/(^|\/)\*\*$/, '$1**/*').split('/').map((s) => (s === '**' ? '(?:[^/]*/)*' : `${s.replace(/[.]/g, '\\.').replace(/\*+/g, '[^/]*').replace(/\?/g, '[^/]')}/`)).join('')}$`);

function generator(seed: number) {
  const next = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
  const word = (alphabet: readonly string[]) => Array.from({ length: 1 + next(3) }, () => alphabet[next(alphabet.length)]).join('');
  return {
    path: () => Array.from({ length: 1 + next(4) }, () => word(['a', 'b'])).join('/'),
    glob: () => Array.from({ length: 1 + next(4) }, () => (next(3) === 0 ? '**' : word(['a', 'b', '*', '?']).replace(/^\*\*+$/, '*'))).join('/'),
  };
}

describe('service-memory — glob của `paths` (T-15-13)', () => {
  it('F15 R21: `*` và `?` không qua `/`, `**` qua 0..n thư mục, phân biệt hoa thường, từ gốc repo; ký tự khác là chữ thường', async () => {
    const yes: [string, string][] = [
      ['src/auth/**', 'src/auth/a/b.ts'], ['src/auth/**', 'src/auth/a.ts'], ['src/**/a.ts', 'src/a.ts'], ['**/a.ts', 'x/y/a.ts'], ['src/*.ts', 'src/a.ts'], ['src/?.ts', 'src/a.ts'],
      ['src/a.ts', 'src/a.ts'], ['Có dấu/サブ/*.md', 'Có dấu/サブ/日本.md'], ['a+(b)[c].ts', 'a+(b)[c].ts'], ['**', 'a'], ['a**c/x', 'abbc/x'],
    ];
    const no: [string, string][] = [
      ['src/*', 'src/a/b.ts'], ['src/?.ts', 'src/ab.ts'], ['src/?.ts', 'src/.ts'], ['Src/**', 'src/a.ts'], ['auth/**', 'src/auth/a.ts'], ['/src/**', 'src/a.ts'], ['./src/**', 'src/a.ts'], ['src', 'src/a.ts'], ['src/**', 'src'], ['*/**', 'src'], ['src/', 'src/a.ts'],
      ['src/a.ts', 'src/axts'], ['src/a', 'src/a.ts'], ['*.{ts,js}', 'a.ts'], ['src/auth/**', 'src/authz/a.ts'], ['a?b/x', 'a/b/x'],
    ];
    for (const [g, f] of yes) expect([g, f, await matches(g, 'zz', f, '0')]).toEqual([g, f, true]);
    for (const [g, f] of no) expect([g, f, await matches(g, 'zz', f, '0')]).toEqual([g, f, false]);
    expect(await matches('**')).toBe(false);
  });

  it('F15 R21: khớp đúng như bản tham chiếu trên 4 000 cặp ngẫu nhiên; danh sách nhiều file cho cùng kết quả với từng file', async () => {
    const g = generator(20261223);
    let hits = 0;
    for (let i = 0; i < 4000; i++) {
      const [glob, files] = [g.glob(), [g.path(), g.path(), g.path()]];
      const want = files.some((f) => reference(glob).test(`${f}/`));
      hits += Number(want);
      expect([glob, files, await matches(glob, ...files)]).toEqual([glob, files, want]);
    }
    expect(hits).toBeGreaterThan(400);
  });

  it('F15 R21: `globWithin` đúng thì mọi file khớp glob trong đều khớp glob ngoài', () => {
    const g = generator(7);
    const files = Array.from({ length: 400 }, g.path);
    let count = 0;
    for (let i = 0; i < 6000; i++) {
      const [inner, outer] = [g.glob(), g.glob()];
      if (!within(inner, outer)) continue;
      count++;
      const [a, b] = [reference(inner), reference(outer)];
      expect([inner, outer, files.filter((f) => a.test(`${f}/`) && !b.test(`${f}/`))]).toEqual([inner, outer, []]);
    }
    expect(count).toBeGreaterThan(300);
    const cases: [string, string, boolean][] = [
      ['src/auth/**', 'src/auth/**', true], ['src/auth/x/*.ts', 'src/auth/**', true], ['src/auth/a.ts', 'src/*/a.ts', true], ['src/**', 'src/auth/**', false],
      ['src/**', 'src/*', false], ['src/*', 'src/?', false], ['src/?', 'src/*', true], ['src/**/*', 'src/**', true], ['src/**', 'src/**/*', true], ['src/auth', 'src/auth/**', false], ['**/*.ts', 'src/**', false], ['src/auth*/x', 'src/auth/**', false],
    ];
    for (const [inner, outer, want] of cases) expect([inner, outer, within(inner, outer)]).toEqual([inner, outer, want]);
  });

  it('F15 R21: submodule (`/` ở cuối) không đọc được bên trong → glob có thể trỏ vào đó thì coi là khớp', async () => {
    for (const g of ['vendor/lib', 'vendor/lib/**', 'vendor/lib/src/*.c', 'vendor/*/src/a.c', '**/a.c', 'vendor/**']) expect([g, await matches(g, 'a.txt', 'vendor/lib/')]).toEqual([g, true]);
    for (const g of ['vendor/libs/a.c', 'vendor/lib2/**', 'lib/**', 'vendor']) expect([g, await matches(g, 'a.txt', 'vendor/lib/')]).toEqual([g, false]);
  });

  it('F15 R21: hết số bước → ném, không trả khớp / không khớp', async () => {
    const files = Array.from({ length: 50 }, (_, i) => `${'a'.repeat(200)}${i}`);
    await expect(fileIndex(files).matches(`${'*a'.repeat(100)}*b`, new Work(10_000))).rejects.toThrow(GlobWorkError);
    // Repo không có file nào để so thì việc tách glob vẫn được tính.
    await expect(fileIndex([]).matches('x'.repeat(100), new Work(50))).rejects.toThrow(GlobWorkError);
    expect(() => within('a/'.repeat(200), `${'**/a/'.repeat(100)}b`, new Work(100))).toThrow(GlobWorkError);
  });
});
