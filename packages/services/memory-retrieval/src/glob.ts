// Glob của trường `paths` (F15 R9, R15, R21, Q1-F15-1): một bộ cho cả index (T-15-05) và lint (T-15-13), gộp ở T-15-22.
// - `*` và `?` trong một đoạn (`?` là một ký tự Unicode); `**` là cả một đoạn, qua 0..n thư mục; `x/**` ở cuối là mọi thứ BÊN TRONG
//   `x` (ít nhất một đoạn, như git). Ký tự khác là chữ thường, kể cả `[id]` của tên file; phân biệt hoa thường.
// - Glob và đường dẫn đều đưa về NFC và bỏ `./`, `/` ở đầu: tính từ gốc repo.
// Glob là dữ liệu của repo: so bằng vòng lặp chỉ quay lại dấu sao gần nhất (không RegExp: mẫu `*a*a*a…` làm RegExp quay lui theo cấp
// số nhân), và mọi phép so trừ vào một `Work`: đếm bước chứ không đo giờ, để cùng một kho luôn cho cùng kết quả.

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
  /** `Infinity`: không trần, không bao giờ cần nhường. */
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
const SURROGATE = /[\uD800-\uDFFF]/;
type Covers = (pattern: string, item: string, work: Work) => boolean;
type PathCovers = (glob: readonly string[], n: number, path: readonly string[], work: Work) => boolean;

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

/**
 * So một đoạn. `glob`: bên phải cũng là glob (`globWithin`): `*` của nó chỉ `*` phủ được, `**` của nó chỉ `**` phủ được. Bên phải là
 * tên file thì `?` khớp mọi ký tự. Chỉ tách theo code point khi có cặp surrogate, để `?` là một ký tự cả với emoji.
 */
function segmentCovers(glob: boolean): Covers {
  const char: Covers = (p, c) => p === c || (p === '?' && !(glob && c === '*'));
  return (p, s, work) => {
    if (glob && s === '**') return false;
    if (p === s) return true;
    if (!WILD.test(p)) return false;
    const split = SURROGATE.test(p) || SURROGATE.test(s);
    const [pc, sc] = split ? [[...p], [...s]] : [p, s];
    return covers(pc, pc.length, sc, '*', char, work);
  };
}
const fileSegment = segmentCovers(false);
const globSegment = segmentCovers(true);
const fileCovers: PathCovers = (glob, n, path, work) => covers(glob, n, path, '**', fileSegment, work);
const globCovers: PathCovers = (glob, n, path, work) => covers(glob, n, path, '**', globSegment, work);

const clean = (s: string): string => s.normalize('NFC').replace(/^(?:\.?\/)+/, '');

/** Glob đã chuẩn hoá và tách đoạn. `a/**` là mọi file dưới `a`, không phải chính `a`: như `a/**\/*`. */
export function globSegments(glob: string): string[] {
  const s = clean(glob).split('/');
  return s.at(-1) === '**' ? [...s, '*'] : s;
}

/**
 * Mọi đường dẫn khớp `inner` có chắc chắn khớp `outer` không, xét trên chữ của hai glob. `true` luôn đúng; phạm vi trùng
 * nhau mà viết khác dạng (`a/*?` và `a/?*`) có thể ra `false`.
 * Nhận glob đã tách (`globSegments`): so mọi cặp mà tách lại mỗi lần thì phần tách tốn hơn phần so và không tính vào `work`.
 */
export const globWithin = (inner: readonly string[], outer: readonly string[], work: Work): boolean => globCovers(outer, outer.length, inner, work);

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

/** Từ `lo`, vị trí đầu tiên không bắt đầu bằng `prefix` (các chuỗi có cùng phần đầu nằm liền nhau trong danh sách đã xếp). */
function prefixEnd(sorted: readonly string[], lo: number, prefix: string): number {
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((sorted[mid] as string).startsWith(prefix)) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

const push = (m: Map<string, number[]>, key: string, i: number): void => void (m.get(key)?.push(i) ?? m.set(key, [i]));
/** Vị trí của `keys` theo thứ tự mã ký tự của khoá (bằng nhau thì theo vị trí). */
const sortedBy = (keys: readonly string[]): number[] =>
  [...keys.keys()].sort((a, b) => ((keys[a] as string) < (keys[b] as string) ? -1 : (keys[a] as string) > (keys[b] as string) ? 1 : a - b));

/** Danh sách file đã chuẩn bị. Mọi chỉ mục là vị trí trong danh sách gốc. */
interface Prepared {
  paths: string[][];
  /** Đường dẫn đã chuẩn hoá, xếp theo mã ký tự, và vị trí gốc tương ứng. */
  sorted: string[];
  order: number[];
  /** Tên file (đoạn cuối), xếp theo mã ký tự, và vị trí gốc tương ứng. */
  names: string[];
  nameOrder: number[];
  /** Theo đuôi của tên file, từ dấu `.` cuối (`.ts`). */
  byExt: Map<string, number[]>;
  /** Theo tên thư mục có trong đường dẫn, ở bất kỳ mức nào. */
  byDir: Map<string, number[]>;
  submodules: string[][];
}

function prepare(files: readonly string[]): Prepared {
  const joined = files.map(clean);
  const paths = joined.map((f) => f.split('/'));
  const [order, base] = [sortedBy(joined), paths.map((p) => p.at(-1) as string)];
  const nameOrder = sortedBy(base);
  const [byExt, byDir] = [new Map<string, number[]>(), new Map<string, number[]>()];
  paths.forEach((p, i) => {
    const name = base[i] as string;
    if (name.includes('.')) push(byExt, name.slice(name.lastIndexOf('.')), i);
    for (const dir of new Set(p.slice(0, -1))) push(byDir, dir, i);
  });
  const submodules = joined.filter((f) => f.endsWith('/')).map((f) => f.slice(0, -1).split('/'));
  return { paths, sorted: order.map((i) => joined[i] as string), order, names: nameOrder.map((i) => base[i] as string), nameOrder, byExt, byDir, submodules };
}

interface Candidates { n: number; at: (k: number) => number }
const listOf = (a: readonly number[] | undefined): Candidates => ({ n: a?.length ?? 0, at: (k) => a?.[k] as number });
function rangeOf(sorted: readonly string[], order: readonly number[], prefix: string): Candidates {
  const lo = lowerBound(sorted, prefix);
  return { n: prefixEnd(sorted, lo, prefix) - lo, at: (k) => order[lo + k] as number };
}

/**
 * Danh sách ngắn nhất chắc chắn chứa mọi file khớp: tên file bắt đầu bằng chữ đứng trước ký tự glob đầu tiên của đoạn cuối, cùng
 * đuôi (đoạn cuối kết thúc bằng chữ có `.`, như `*.ts`), có thư mục là một đoạn chữ của glob, hay cùng phần đứng trước đoạn glob đầu
 * tiên. Không tốn bước so.
 */
function candidates(ix: Prepared, segs: readonly string[], wild: number, head: string, tail: string): Candidates {
  const prefix = segs.slice(0, wild).map((s) => `${s}/`).join('');
  const options = [rangeOf(ix.names, ix.nameOrder, head), rangeOf(ix.sorted, ix.order, prefix)];
  if (tail.includes('.')) options.push(listOf(ix.byExt.get(tail.slice(tail.lastIndexOf('.')))));
  for (const s of segs.slice(0, -1)) if (!WILD.test(s)) options.push(listOf(ix.byDir.get(s)));
  return options.reduce((a, b) => (b.n < a.n ? b : a));
}

/** Vị trí các file khớp, theo thứ tự ứng viên; trả -1 khi đến lúc nhường event loop. Hết số bước → ném. */
function* scan(ix: Prepared, glob: string, work: Work): Generator<number> {
  // Tách glob cũng tốn việc, và phải nhường event loop cả khi repo không có file nào để so.
  work.spend(glob.length);
  if (work.due()) yield -1;
  const segs = globSegments(glob);
  const wild = segs.findIndex((s) => WILD.test(s));
  if (wild < 0) {
    const exact = segs.join('/');
    for (let k = lowerBound(ix.sorted, exact); ix.sorted[k] === exact; k++) yield ix.order[k] as number;
    return;
  }
  const last = segs.at(-1) as string;
  const first = last.search(WILD);
  // Chữ ở hai đầu đoạn cuối: loại nhanh theo tên file bằng một phép so chuỗi trước khi so từng ký tự.
  const head = first < 0 ? last : last.slice(0, first);
  const tail = first < 0 ? '' : last.slice(Math.max(last.lastIndexOf('*'), last.lastIndexOf('?')) + 1);
  const pick = candidates(ix, segs, wild, head, tail);
  const cost = 1 + ((head.length + tail.length) >> 5);
  for (let k = 0; k < pick.n; k++) {
    if (work.due()) yield -1;
    work.spend(cost);
    const i = pick.at(k);
    const path = ix.paths[i] as string[];
    const name = path.at(-1) as string;
    if (!name.startsWith(head) || !name.endsWith(tail)) continue;
    if (fileSegment(last, name, work) && fileCovers(segs, segs.length, path, work)) yield i;
  }
}

export interface FileIndex {
  /** Có file nào khớp không. Submodule (`/` ở cuối) mà glob có thể trỏ vào trong cũng tính. Hết số bước → ném `GlobWorkError`. */
  matches(glob: string, work: Work): Promise<boolean>;
  /** Mọi file khớp, giữ nguyên chữ và thứ tự của danh sách gốc. Không trần bước (mặc định): dùng cho danh sách nhỏ. */
  files(glob: string, work?: Work): string[];
}

/** Danh sách file (đường dẫn từ gốc repo, ngăn bằng `/`) chuẩn bị một lần, vì một danh sách được so với hàng nghìn glob. */
export function fileIndex(files: readonly string[]): FileIndex {
  const ix = prepare(files);
  return {
    async matches(glob, work) {
      for (const i of scan(ix, glob, work)) {
        if (i >= 0) return true;
        await work.rest();
      }
      const segs = globSegments(glob);
      // Submodule nằm trọn trong một phần đầu của glob → glob có thể trỏ vào trong đó.
      for (const s of ix.submodules) {
        if (work.due()) await work.rest();
        if (segs.some((_, k) => fileCovers(segs, k + 1, s, work))) return true;
      }
      return false;
    },
    files(glob, work = new Work(Infinity)) {
      return [...scan(ix, glob, work)].filter((i) => i >= 0).sort((a, b) => a - b).map((i) => files[i] as string);
    },
  };
}

/** Mọi đường dẫn ở một commit, từ gốc repo, dấu `/`; submodule có `/` ở cuối. Không đọc đủ được → ném. */
export type RepoFiles = (root: string, sha: string) => Promise<readonly string[]>;
