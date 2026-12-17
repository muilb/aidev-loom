// T-08-07: phần đọc nội dung file cho quy tắc policy — khoá JSON, bảng TOML, heuristic test (02 §8.2: "có thể sai").
import picomatch from 'picomatch';

/** JSON ổn định (khoá sắp xếp) để so hai giá trị. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v !== null && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'undefined';
}

/** Giá trị ở khoá `a.b` của file JSON; `undefined` khi không có khoá / không có file; ném lỗi khi JSON hỏng. */
function jsonAt(text: string | null, key: string): string | undefined {
  if (text === null) return undefined;
  let cur: unknown = JSON.parse(text);
  for (const part of key.split('.')) {
    if (cur === null || typeof cur !== 'object' || Array.isArray(cur) || !Object.hasOwn(cur, part)) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return stable(cur);
}

/**
 * Văn bản các bảng `[key]`, `[key.*]`, `[[key…]]` của file TOML (so văn bản, không parse TOML — plan F08 §6).
 * Giới hạn đã biết: không thấy khoá viết dạng chấm / bảng inline trong bảng cha (vd `pytest = {…}` trong `[tool]`).
 */
function tomlTables(text: string | null, key: string): string {
  if (text === null) return '';
  const out: string[] = [];
  let inside = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const header = /^\[\[?\s*([^\]]+?)\s*\]\]?\s*(#.*)?$/.exec(line);
    if (header) {
      const name = (header[1] ?? '').replace(/\s*\.\s*/g, '.').replace(/"/g, '');
      inside = name === key || name.startsWith(`${key}.`);
    }
    if (inside && line !== '' && !line.startsWith('#')) out.push(line);
  }
  return out.join('\n');
}

/** Khoá `key` của file cấu hình runner có đổi giữa hai bản không. JSON theo khoá, TOML theo bảng, file khác: cả file. */
export function configKeyChanged(path: string, key: string, before: string | null, after: string | null): boolean {
  if (/\.json$/i.test(path)) return jsonAt(before, key) !== jsonAt(after, key);
  if (/\.toml$/i.test(path)) return tomlTables(before, key) !== tomlTables(after, key);
  return before !== after;
}

/** File test theo quy ước phổ biến (JS/TS, Python, Go). Heuristic. */
const testGlob = picomatch(
  ['**/*.{test,spec}.{js,jsx,ts,tsx,mjs,cjs,mts,cts}', '**/__tests__/**', '**/test_*.py', '**/*_test.py', '**/*_test.go', '**/tests/**/*.py'],
  { dot: true },
);
export const isTestFile = (path: string): boolean => testGlob(path);

const SKIP_PATTERNS = [
  /\b(?:it|test|describe|context|suite)\.(?:skip|todo)\b/g,
  /\b(?:xit|xtest|xdescribe|xcontext)\s*\(/g,
  /\.skipIf\s*\(/g,
  /@pytest\.mark\.(?:skip|skipif|xfail)\b/g,
  /\bpytest\.skip\s*\(/g,
  /@unittest\.skip/g,
  /\bt\.Skip(?:Now|f)?\s*\(/g,
];
const TEST_PATTERNS = [/\b(?:x?it|x?test)(?:\.(?:each|concurrent|only|fails|skip|todo|skipIf|runIf)(?:\([^)]*\))?)?\s*\(/g, /^\s*(?:async\s+)?def\s+test_\w*\s*\(/gm, /^func\s+Test\w*\s*\(/gm];

const countAll = (text: string | null, patterns: readonly RegExp[]): number =>
  text === null ? 0 : patterns.reduce((n, re) => n + (text.match(re)?.length ?? 0), 0);

/** Số chỗ bỏ qua test (`it.skip`, `xit`, `@pytest.mark.skip`, `t.Skip`…). Heuristic. */
export const countSkips = (text: string | null): number => countAll(text, SKIP_PATTERNS);
/** Số khai báo test (`it(`, `test(`, `def test_`, `func Test`). Heuristic. */
export const countTests = (text: string | null): number => countAll(text, TEST_PATTERNS);
