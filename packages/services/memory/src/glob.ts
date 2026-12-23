// Glob của `paths` (F15 R9, R15, Q1-F15-1; T-15-05): chỉ `*`, `?` trong một đoạn và `**` là cả một đoạn (0 đoạn trở lên); ký tự khác
// là chữ thường, kể cả `[id]` của tên file. So từng ký tự, phân biệt hoa thường như git. Không dùng RegExp: glob do repo viết, mẫu
// `*a*a*a…` làm RegExp quay lui theo cấp số nhân.

/** So có ký tự đại diện: `star` khớp 0 phần tử trở lên. Chỉ quay lui về dấu sao gần nhất nên tối đa là tích hai độ dài. */
function wild<P, T>(pattern: readonly P[], items: readonly T[], star: P, eq: (p: P, t: T) => boolean): boolean {
  let [p, i, lastStar, mark] = [0, 0, -1, 0];
  while (i < items.length) {
    if (p < pattern.length && pattern[p] !== star && eq(pattern[p] as P, items[i] as T)) {
      p++;
      i++;
    } else if (p < pattern.length && pattern[p] === star) {
      lastStar = p++;
      mark = i;
    } else if (lastStar >= 0) {
      p = lastStar + 1;
      i = ++mark;
    } else return false;
  }
  while (p < pattern.length && pattern[p] === star) p++;
  return p === pattern.length;
}

const clean = (s: string): string => s.normalize('NFC').replace(/^(?:\.?\/)+/, '');
const segment = (p: string, s: string): boolean => (/[*?]/.test(p) ? wild([...p], [...s], '*', (a, b) => a === '?' || a === b) : p === s);

/**
 * Hàm trả các file (đường dẫn từ gốc repo, ngăn bằng `/`) khớp một glob, giữ nguyên chữ và thứ tự của `files`. File chuẩn bị một lần
 * vì một câu hỏi so với hàng nghìn glob.
 */
export function globFiles(files: readonly string[]): (glob: string) => string[] {
  const prepared = files.map((file) => ({ file, path: clean(file) })).map((f) => ({ ...f, segments: f.path.split('/') }));
  return (glob) => {
    const g = clean(glob);
    const at = g.search(/[*?]/);
    if (at < 0) return prepared.filter((f) => f.path === g).map((f) => f.file);
    const split = g.split('/');
    // `x/**` ở cuối là mọi thứ BÊN TRONG `x` (như git): cần ít nhất một đoạn, nên `a*/**` không khớp file `a`.
    const pattern = split.length > 1 && split.at(-1) === '**' ? [...split.slice(0, -1), '*', '**'] : split;
    // Phần chữ trước ký tự đại diện đầu tiên loại nhanh gần hết file.
    const prefix = g.slice(0, at);
    return prepared.filter((f) => f.path.startsWith(prefix) && wild(pattern, f.segments, '**', segment)).map((f) => f.file);
  };
}
