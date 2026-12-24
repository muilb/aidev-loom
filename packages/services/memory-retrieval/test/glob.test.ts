// Glob của `paths` (F15 R9, R15, R21): một bộ cho index (T-15-05) và lint (T-15-13), gộp ở T-15-22. So với cách hiểu bằng RegExp
// trên dữ liệu sinh ngẫu nhiên có hạt giống cố định.
import { describe, expect, it } from 'vitest';
import { fileIndex, globSegments, globWithin, GlobWorkError, Work } from '../src/glob.ts';

const plenty = () => new Work(1e9);
const within = (inner: string, outer: string, work = plenty()) => globWithin(globSegments(inner), globSegments(outer), work);
const matches = (glob: string, ...files: string[]) => fileIndex(files).matches(glob, plenty());

/** Bản tham chiếu: glob → RegExp trên đường dẫn có `/` ở cuối mỗi đoạn; `**` ở cuối cần ít nhất một đoạn. Chỉ dùng với mẫu ngắn. */
const reference = (glob: string): RegExp =>
  new RegExp(`^${glob.replace(/(^|\/)\*\*$/, '$1**/*').split('/').map((s) => (s === '**' ? '(?:[^/]*/)*' : `${s.replace(/[.]/g, '\\.').replace(/\*+/g, '[^/]*').replace(/\?/g, '[^/]')}/`)).join('')}$`);
/** `./`, `/` ở đầu glob và đường dẫn không tính. */
const strip = (s: string) => s.replace(/^(?:\.?\/)+/, '');
const refHit = (glob: string, file: string) => reference(strip(glob)).test(`${strip(file)}/`);

function generator(seed: number) {
  const next = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
  const word = (alphabet: readonly string[]) => Array.from({ length: 1 + next(3) }, () => alphabet[next(alphabet.length)]).join('');
  return {
    path: (alphabet = ['a', 'b']) => Array.from({ length: 1 + next(4) }, () => word(alphabet)).join('/'),
    glob: (alphabet = ['a', 'b', '*', '?']) => Array.from({ length: 1 + next(4) }, () => (next(3) === 0 ? '**' : word(alphabet).replace(/^\*\*+$/, '*'))).join('/'),
  };
}

describe('service-memory — glob của `paths` (T-15-13, T-15-22)', () => {
  it('F15 R21: `*` và `?` không qua `/`, `**` qua 0..n thư mục, phân biệt hoa thường, từ gốc repo; ký tự khác là chữ thường', async () => {
    const yes: [string, string][] = [
      ['src/auth/**', 'src/auth/a/b.ts'], ['src/auth/**', 'src/auth/a.ts'], ['src/**/a.ts', 'src/a.ts'], ['**/a.ts', 'x/y/a.ts'], ['src/*.ts', 'src/a.ts'], ['src/?.ts', 'src/a.ts'],
      ['src/a.ts', 'src/a.ts'], ['Có dấu/サブ/*.md', 'Có dấu/サブ/日本.md'], ['a+(b)[c].ts', 'a+(b)[c].ts'], ['**', 'a'], ['a**c/x', 'abbc/x'], ['/src/**', 'src/a.ts'], ['./src/**', 'src/a.ts'],
    ];
    const no: [string, string][] = [
      ['src/*', 'src/a/b.ts'], ['src/?.ts', 'src/ab.ts'], ['src/?.ts', 'src/.ts'], ['Src/**', 'src/a.ts'], ['auth/**', 'src/auth/a.ts'], ['../src/**', 'src/a.ts'], ['src', 'src/a.ts'], ['src/**', 'src'], ['*/**', 'src'], ['src/', 'src/a.ts'],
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
      const want = files.some((f) => refHit(glob, f));
      hits += Number(want);
      expect([glob, files, await matches(glob, ...files)]).toEqual([glob, files, want]);
    }
    expect(hits).toBeGreaterThan(400);
  });

  it('AC-15-28 (T-15-22): index (`files`) và lint (`matches`) cùng một ngữ nghĩa: trên danh sách lớn, đúng từng file như bản tham chiếu', async () => {
    // Có `.` để đi qua nhánh lọc theo đuôi file; có thư mục lặp lại để đi qua nhánh lọc theo tên thư mục.
    const g = generator(42);
    const files = [...new Set(Array.from({ length: 600 }, () => g.path(['a', 'b', '.'])))];
    const index = fileIndex(files);
    let some = 0;
    for (let i = 0; i < 3000; i++) {
      const glob = g.glob(['a', 'b', '*', '?', '.']);
      const want = files.filter((f) => refHit(glob, f));
      some += Number(want.length > 0);
      expect([glob, index.files(glob)]).toEqual([glob, want]);
      expect([glob, await index.matches(glob, plenty())]).toEqual([glob, want.length > 0]);
    }
    expect(some).toBeGreaterThan(600);
  });

  it('F15 R9, R21 (T-15-22): chữ Unicode — glob và file đưa về NFC, `?` là một ký tự kể cả emoji và `*` trong tên file; `files` giữ chữ và thứ tự gốc', async () => {
    const nfd = 'tài liệu/ghi chú.md'.normalize('NFD');
    for (const [g, f] of [['tài liệu/*.md', nfd], [nfd.replace('.md', '.*'), 'tài liệu/ghi chú.md'], ['a?b', 'a😀b'], ['a?b', 'a*b'], ['**/??.ts', 'x/日本.ts']]) {
      expect([g, f, await matches(g as string, f as string), fileIndex([f as string]).files(g as string)]).toEqual([g, f, true, [f]]);
    }
    expect(await matches('a??b', 'a😀b')).toBe(false);
    expect(fileIndex(['src/b.ts', './src/a.ts', 'x.ts', 'src/a.ts']).files('src/*.ts')).toEqual(['src/b.ts', './src/a.ts', 'src/a.ts']);
    expect(fileIndex(['src/a.ts', 'x/src/a.ts', './src/a.ts']).files('/src/a.ts')).toEqual(['src/a.ts', './src/a.ts']);
  });

  it('AC-15-28 (T-15-22): repo 100 000 file — glob `**/*.ext`, `**/name`, `**/dir/*` khớp hay không đều xong trong vài bước mỗi file', async () => {
    const exts = ['ts', 'tsx', 'js', 'json', 'md', 'css', 'go', 'py'];
    const files = Array.from({ length: 100_000 }, (_, i) => `packages/p${i % 40}/src/m${i % 300}/session-header-component-${i}${i % 3 ? '.test' : ''}.${exts[i % 8]}`);
    const index = fileIndex(files);
    // [glob, có khớp, trần bước]. Bản cũ tốn hàng chục bước mỗi file với mẫu không khớp (cả repo: hàng triệu bước mỗi glob).
    const cases: [string, boolean, number][] = [
      // Không file nào cùng đuôi, cùng tên hay có thư mục đó → gần như không tốn bước.
      ['**/*.rs', false, 1000], ['**/*.java', false, 1000], ['**/test/*.ts', false, 1000], ['**/README.md', false, 1000], ['packages/**/*.vue', false, 1000],
      // 12 500 file `.ts`: một phép so chuỗi mỗi file.
      ['**/*-old.ts', false, 30_000], ['**/*.d.ts', false, 30_000],
      // Phần đầu đường dẫn `packages/p5/src/m5/` hẹp hơn mọi thư mục, đuôi và phần đầu tên file (166 file).
      ['packages/p5/src/m5/s*-1.ts', false, 250], ['**/x*', false, 1000],
      ['**/*.ts', true, 1000], ['**/session-header-component-99999.*', true, 1000], ['packages/p5/**/*.test.css', true, 1000], ['**/m17/*-17.test.tsx', true, 1000], ['**/m17/*-317.test.tsx', false, 1000],
    ];
    for (const [glob, want, steps] of cases) expect([glob, await index.matches(glob, new Work(steps))]).toEqual([glob, want]);
  });

  it('F15 R21: `globWithin` đúng thì mọi file khớp glob trong đều khớp glob ngoài', () => {
    const g = generator(7);
    const files = Array.from({ length: 400 }, () => g.path());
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
      ['./src/auth/*', 'src/auth/**', true], ['src/😀/a', 'src/?/a', true],
    ];
    for (const [inner, outer, want] of cases) expect([inner, outer, within(inner, outer)]).toEqual([inner, outer, want]);
  });

  it('F15 R21: submodule (`/` ở cuối) không đọc được bên trong → glob có thể trỏ vào đó thì coi là khớp', async () => {
    for (const g of ['vendor/lib', 'vendor/lib/**', 'vendor/lib/src/*.c', 'vendor/*/src/a.c', '**/a.c', 'vendor/**']) expect([g, await matches(g, 'a.txt', 'vendor/lib/')]).toEqual([g, true]);
    for (const g of ['vendor/libs/a.c', 'vendor/lib2/**', 'lib/**', 'vendor']) expect([g, await matches(g, 'a.txt', 'vendor/lib/')]).toEqual([g, false]);
  });

  it('F15 R21: hết số bước → ném, không trả khớp / không khớp', async () => {
    // Tên file qua được phép lọc nhanh (cùng chữ cuối `b`) nên phải so từng ký tự.
    const files = Array.from({ length: 50 }, (_, i) => `${'a'.repeat(200)}${i}b`);
    await expect(fileIndex(files).matches(`${'*a'.repeat(201)}*b`, new Work(10_000))).rejects.toThrow(GlobWorkError);
    // File bị loại nhanh theo tên vẫn tốn bước.
    await expect(fileIndex(Array.from({ length: 5000 }, (_, i) => `f${i}.ts`)).matches('**/*-old.ts', new Work(1000))).rejects.toThrow(GlobWorkError);
    // Repo không có file nào để so thì việc tách glob vẫn được tính.
    await expect(fileIndex([]).matches('x'.repeat(100), new Work(50))).rejects.toThrow(GlobWorkError);
    expect(() => within('a/'.repeat(200), `${'**/a/'.repeat(100)}b`, new Work(100))).toThrow(GlobWorkError);
  });
});

describe('service-memory — glob của `paths` cho index (T-15-05, Q1-F15-1)', () => {
  const hit = (glob: string, file: string) => fileIndex([file]).files(glob).length === 1;

  it.each([
    ['src/auth/**', 'src/auth/a/b.ts', true], ['src/auth/**', 'src/auth/a.ts', true], ['src/auth/**', 'src/authz/a.ts', false], ['src/auth/**', 'src/auth', false], ['src/a*/**', 'src/auth', false], ['?/**', 'a', false], ['a*/**', 'ab/c', true],
    ['src/*.ts', 'src/a.ts', true], ['src/*.ts', 'src/a/b.ts', false], ['src/*/b.ts', 'src/a/b.ts', true], ['src/?.ts', 'src/a.ts', true], ['src/?.ts', 'src/ab.ts', false], ['src/?.ts', 'src/.ts', false],
    ['**/x.ts', 'x.ts', true], ['**/x.ts', 'a/b/x.ts', true], ['**/x.ts', 'a/yx.ts', false], ['a/**/z/*.ts', 'a/z/1.ts', true], ['a/**/z/*.ts', 'a/z/q/z/1.ts', true], ['a/**/z/*.ts', 'a/b/1.ts', false],
    ['a/x**y', 'a/x1y', true], ['a/x**y', 'a/x/y', false], ['**', 'a/b', true], ['*', 'a/b', false],
    ['src/api/client.ts', 'src/api/client.ts', true], ['src/api/client.ts', 'src/api/Client.ts', false], ['src/api', 'src/api/client.ts', false],
    ['app/[id]/*.tsx', 'app/[id]/page.tsx', true], ['app/[id]/*.tsx', 'app/i/page.tsx', false], ['a.ts', 'axts', false], ['./src/*', 'src/a', true], ['/src/*', 'src/a', true],
    ['tài liệu/*'.normalize('NFD'), 'tài liệu/a.md', true], ['a/*b*c', 'a/xbybzc', true], ['a/*b*c', 'a/xbybz', false],
  ])('%s với %s → %s (index và lint như nhau)', async (glob, file, want) => {
    expect(hit(glob, file)).toBe(want);
    expect(await matches(glob, file)).toBe(want);
  });

  it('glob ác ý không làm treo: thời gian theo tích độ dài, không theo cấp số nhân', () => {
    const start = performance.now();
    // Cùng chữ cuối với file để qua phép lọc nhanh.
    expect(hit(`${'*a'.repeat(240)}b`, `${'a'.repeat(500)}cb`)).toBe(false);
    expect(hit(`${'**/a/'.repeat(90)}b`, `${'a/'.repeat(240)}c/b`)).toBe(false);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});