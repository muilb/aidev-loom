// Glob của trường `paths` (F15 R15, Q1-F15-1; T-15-13): `*` và `?` trong một đoạn, `**` là cả đoạn (0..n thư mục; ở cuối thì phải
// còn tên file); so phân biệt hoa thường, từ gốc repo. Glob là dữ liệu của repo: so bằng vòng lặp chỉ quay lại dấu sao gần nhất (không RegExp), và mọi phép so
// trừ vào một `Work` chung: đếm bước chứ không đo giờ, để cùng một kho luôn cho cùng kết quả.

/** Hết số bước: chưa kiểm xong, bên gọi không được coi là khớp hay không khớp. */
export class GlobWorkError extends Error {
  constructor() {
    super('glob: hết số bước cho phép');
    this.name = 'GlobWorkError';
  }
}

/** Số bước giữa hai lần nhường event loop. */
const SLICE = 500_000;

export class Work {
  private left: number;
  private mark: number;
  constructor(max: number) {
    this.left = this.mark = max;
  }

  spend(steps: number): void {
    this.left -= steps;
    if (this.left < 0) throw new GlobWorkError();
  }

  /** Nhường event loop nếu đã chạy đủ một quãng. Gọi `if (work.due()) await work.rest()` để không tạo promise ở mỗi vòng. */
  due(): boolean {
    return this.mark - this.left >= SLICE;
  }

  rest(): Promise<void> {
    this.mark = this.left;
    return new Promise((r) => setImmediate(r));
  }
}

const WILD = /[*?]/;
type Covers = (pattern: string, item: string, work: Work) => boolean;

/** `n` phần tử đầu của mẫu phủ hết `items`; `star` nuốt 0..n phần tử. Tối đa `n × items.length` lần so. */
function covers(pattern: ArrayLike<string>, n: number, items: ArrayLike<string>, star: string, one: Covers, work: Work): boolean {
  let i = 0;
  let j = 0;
  let back = -1;
  let mark = 0;
  while (j < items.length) {
    work.spend(1);
    if (i < n && pattern[i] === star) {
      back = i++;
      mark = j;
    } else if (i < n && one(pattern[i] as string, items[j] as string, work)) {
      i++;
      j++;
    } else if (back >= 0) {
      i = back + 1;
      j = ++mark;
    } else return false;
  }
  while (i < n && pattern[i] === star) i++;
  return i === n;
}

// Bên phải có thể là glob (`globWithin`): `*` của nó chỉ `*` phủ được, `**` của nó chỉ `**` phủ được.
const charCovers: Covers = (p, c) => p === c || (p === '?' && c !== '*');
const segmentCovers: Covers = (p, s, work) => s !== '**' && (p === s || (WILD.test(p) && covers(p, p.length, s, '*', charCovers, work)));
const pathCovers = (glob: readonly string[], n: number, path: readonly string[], work: Work): boolean => covers(glob, n, path, '**', segmentCovers, work);

/** `a/**` là mọi file dưới `a`, không phải chính `a`: như `a/**\/*`. */
export function globSegments(glob: string): string[] {
  const s = glob.split('/');
  return s.at(-1) === '**' ? [...s, '*'] : s;
}

/**
 * Mọi đường dẫn khớp `inner` có chắc chắn khớp `outer` không, xét trên chữ của hai glob. `true` luôn đúng; phạm vi trùng
 * nhau mà viết khác dạng (`a/*?` và `a/?*`) có thể ra `false`.
 * Nhận glob đã tách (`globSegments`): so mọi cặp mà tách lại mỗi lần thì phần tách tốn hơn phần so và không tính vào `work`.
 */
export const globWithin = (inner: readonly string[], outer: readonly string[], work: Work): boolean => pathCovers(outer, outer.length, inner, work);

/** Vị trí đầu tiên trong `sorted` không đứng trước `s`. */
function lowerBound(sorted: readonly string[], s: string): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((sorted[mid] as string) < s) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export interface FileIndex {
  /** Có file nào khớp không. */
  matches(glob: string, work: Work): Promise<boolean>;
}

/** Danh sách file của một commit. `/` ở cuối = submodule, không biết bên trong có gì. */
export function fileIndex(files: readonly string[]): FileIndex {
  const sorted = [...files].sort();
  const split = sorted.map((f) => f.split('/'));
  const byName = new Map<string, number[]>();
  split.forEach((path, i) => {
    const same = byName.get(path.at(-1) as string);
    if (same) same.push(i);
    else byName.set(path.at(-1) as string, [i]);
  });
  const submodules = sorted.filter((f) => f.endsWith('/')).map((f) => f.slice(0, -1).split('/'));

  /** File đáng so: cùng tên file nếu đoạn cuối không có ký tự glob, không thì cùng phần đứng trước ký tự glob đầu tiên. */
  function* candidates(segments: readonly string[], wild: number): Generator<string[]> {
    const last = segments.at(-1) as string;
    if (!WILD.test(last)) {
      for (const i of byName.get(last) ?? []) yield split[i] as string[];
      return;
    }
    const prefix = segments.slice(0, wild).map((s) => `${s}/`).join('');
    for (let i = lowerBound(sorted, prefix); sorted[i]?.startsWith(prefix) === true; i++) yield split[i] as string[];
  }

  return {
    async matches(glob, work) {
      // Tách glob cũng tốn việc, và phải nhường event loop cả khi repo không có file nào để so.
      work.spend(glob.length);
      if (work.due()) await work.rest();
      const segments = globSegments(glob);
      const wild = segments.findIndex((s) => WILD.test(s));
      if (wild < 0 && sorted[lowerBound(sorted, glob)] === glob) return true;
      const last = segments.at(-1) as string;
      for (const path of wild < 0 ? [] : candidates(segments, wild)) {
        if (work.due()) await work.rest();
        work.spend(1);
        // Loại nhanh theo tên file trước khi so cả đường dẫn.
        if (segmentCovers(last, path.at(-1) as string, work) && pathCovers(segments, segments.length, path, work)) return true;
      }
      // Submodule nằm trọn trong một phần đầu của glob → glob có thể trỏ vào trong đó.
      for (const s of submodules) {
        if (work.due()) await work.rest();
        if (segments.some((_, k) => pathCovers(segments, k + 1, s, work))) return true;
      }
      return false;
    },
  };
}
