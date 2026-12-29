// Đi cây git theo glob của `paths` mà không gọi git cho từng glob (F15 R42, T-15-24). Khớp đúng như pathspec `:(glob)` của git: so
// theo byte (tên là latin1, mỗi ký tự một byte), `*` và `?` trong một đoạn, `**` là cả một đoạn, đường dẫn không có ký tự glob thì
// khớp cả thư mục trùng tên. Dạng glob mà git hiểu khác (`a**`, `a//b`, `..`) không đi đường này: xem `isPlainGlob`.
// Khác git ở một chỗ: thư mục có tên đúng là chữ của glob, như thư mục `a*` với glob `a*` (Windows không tạo được tên này).
import { WorkspaceError, type GitClient } from './git.ts';
import { TREE_MODE, treeEntries } from './proven-objects.ts';
import type { Entry } from './tree-hash.ts';

export type Side = Pick<Entry, 'mode' | 'oid'>;

/** Một đường dẫn (byte, latin1) không phải thư mục, khác nhau giữa hai cây; null = phía đó không có. */
export interface Item {
  path: string;
  before: Side | null;
  after: Side | null;
}

/** Phần còn khớp được của các glob ở một cặp thư mục. Hai commit có chung thư mục thì chung nút, nên chỉ đi một lần. */
export interface WalkNode {
  dir: string;
  before: string | null;
  after: string | null;
  /** Phần glob chưa khớp. Bắt đầu bằng `/` = glob không có ký tự đặc biệt nào; `**` = mọi thứ bên dưới. */
  rests: readonly string[];
  items: Item[];
  kids: WalkNode[];
}

/** Trần số nút và đường dẫn của một lượt đi: quá thì ném, bên gọi hỏi git từng glob. */
const MAX_WALK = 400_000;
/** Số thư mục mỗi lần đọc: đọc xong thì băm và tách liền một mạch, nên lô quá lớn làm engine đứng. */
const READ = 2_000;

/** Nhường event loop khi đã chạy liền quá 15 ms: kho lớn có hàng trăm nghìn mục mà engine còn phải trả lời việc khác. */
export function breather(): () => Promise<void> | undefined {
  let mark = performance.now();
  return () => (performance.now() - mark < 15 ? undefined : new Promise<void>((r) => setImmediate(r)).then(() => void (mark = performance.now())));
}

const clean = (glob: string): string => glob.replace(/^(?:\.?\/)+/, '');

/** Glob mà `restsOf` hiểu đúng như git: đường dẫn đã chuẩn, `**` chỉ đứng một mình trong một đoạn, không có `\`, `:`, NUL. */
export const isPlainGlob = (glob: string): boolean =>
  !/[\\:\0]/.test(glob) && clean(glob).split('/').every((s) => s !== '' && s !== '.' && s !== '..' && (s === '**' || !s.includes('**')));

/** Trạng thái đầu ở gốc repo cho các glob đã qua `isPlainGlob`. */
export function restsOf(globs: readonly string[]): string[] {
  const bytes = globs.map((g) => Buffer.from(clean(g), 'utf8').toString('latin1'));
  return merged(bytes.map((g) => (/[*?[]/.test(g) ? g : `/${g}`)));
}

/** Bỏ trùng và xếp thứ tự, để cùng một trạng thái luôn cùng khoá; `**` đã gồm mọi thứ khác. */
const merged = (rests: readonly string[]): string[] => (rests.includes('**') ? ['**'] : [...new Set(rests)].sort());

/** Một đoạn tên có khớp `pattern` (`*`, `?`) không; quay lui chỉ tới dấu sao gần nhất. */
function segmentMatches(pattern: string, name: string): boolean {
  let [i, j, star, mark] = [0, 0, -1, 0];
  while (j < name.length) {
    if (pattern[i] === '*') {
      star = i++;
      mark = j;
    } else if (i < pattern.length && (pattern[i] === '?' || pattern[i] === name[j])) {
      i++;
      j++;
    } else if (star >= 0) {
      i = star + 1;
      j = ++mark;
    } else return false;
  }
  while (pattern[i] === '*') i++;
  return i === pattern.length;
}

/** Mục tên `name`: là file thì có khớp không (`hit`), là thư mục thì còn khớp gì bên trong (`down`). */
function step(rests: readonly string[], name: string): { hit: boolean; down: string[] } {
  if (rests[0] === '**') return { hit: true, down: ['**'] };
  let hit = false;
  const down: string[] = [];
  for (let rest of rests) {
    const literal = rest.startsWith('/');
    if (literal) rest = rest.slice(1);
    // Mỗi `**` qua 0 thư mục (thử luôn phần sau nó) hoặc giữ nguyên cho thư mục con.
    while (rest.startsWith('**/')) {
      down.push(rest);
      rest = rest.slice(3);
    }
    const cut = rest.indexOf('/');
    const head = cut < 0 ? rest : rest.slice(0, cut);
    if (head === '**') {
      hit = true;
      down.push('**');
    } else if (literal ? head === name : segmentMatches(head, name)) {
      if (cut >= 0) down.push(literal ? rest.slice(cut) : rest.slice(cut + 1));
      else {
        hit = true;
        if (literal) down.push('**');
      }
    }
  }
  return { hit, down: merged(down) };
}

const treeOid = (e: Side | undefined): string | null => (e?.mode === TREE_MODE ? e.oid : null);
const leaf = (e: Side | undefined): Side | null => (e === undefined || e.mode === TREE_MODE ? null : { mode: e.mode, oid: e.oid });

export interface TreeWalk {
  /** Nút gốc của hai cây (`after` null: liệt kê cả `before`). Chưa đọc gì cho tới `expand`. */
  root(before: string, after: string | null, rests: readonly string[]): WalkNode;
  /** Đọc hết các nút dưới `roots`, mỗi tầng thư mục một lần gọi git; thư mục giống nhau ở hai phía bỏ qua. */
  expand(roots: readonly WalkNode[]): Promise<void>;
}

export function createTreeWalk(git: GitClient, repo: string): TreeWalk {
  const trees = new Map<string, ReadonlyMap<string, Entry>>();
  const nodes = new Map<string, WalkNode>();
  const expanded = new Set<WalkNode>();
  let size = 0;
  const grow = (): void => {
    if (++size > MAX_WALK) throw new WorkspaceError('git_failed', 'So nhiều commit: danh sách file quá dài');
  };
  const node = (dir: string, before: string | null, after: string | null, rests: readonly string[]): WalkNode => {
    const key = [dir, before, after, ...rests].join('\0');
    const known = nodes.get(key);
    if (known) return known;
    grow();
    const made: WalkNode = { dir, before, after, rests, items: [], kids: [] };
    nodes.set(key, made);
    return made;
  };
  const entries = (oid: string | null): ReadonlyMap<string, Entry> => trees.get(oid ?? '') ?? new Map<string, Entry>();
  const open = (n: WalkNode): void => {
    const [a, b] = [entries(n.before), entries(n.after)];
    for (const name of new Set([...a.keys(), ...b.keys()])) {
      const [x, y] = [a.get(name), b.get(name)];
      if (x?.oid === y?.oid && x?.mode === y?.mode) continue;
      const { hit, down } = step(n.rests, name);
      const [before, after] = [leaf(x), leaf(y)];
      if (hit && (before ?? after) !== null) {
        grow();
        n.items.push({ path: n.dir + name, before, after });
      }
      if (down.length > 0 && (treeOid(x) ?? treeOid(y)) !== null) n.kids.push(node(`${n.dir}${name}/`, treeOid(x), treeOid(y), down));
    }
  };
  return {
    root: (before, after, rests) => node('', before, after, rests),
    async expand(roots) {
      for (let level = [...roots]; level.length > 0; ) {
        const fresh = [...new Set(level)].filter((n) => !expanded.has(n));
        const need = [...new Set(fresh.flatMap((n) => [n.before, n.after]))].filter((o): o is string => o !== null && !trees.has(o));
        const rest = breather();
        for (let at = 0; at < need.length; at += READ) {
          const some = need.slice(at, at + READ);
          for (const [i, es] of (await treeEntries(git, repo, some)).entries()) {
            trees.set(some[i] as string, new Map(es.map((e) => [e.name, e])));
            await rest();
          }
        }
        for (const n of fresh) {
          await rest();
          open(n);
          expanded.add(n);
        }
        level = fresh.flatMap((n) => n.kids);
      }
    },
  };
}

/** Mọi nút dưới `roots`, mỗi nút một lần. */
export function nodesUnder(roots: readonly WalkNode[]): Set<WalkNode> {
  const seen = new Set(roots);
  for (const n of seen) for (const k of n.kids) seen.add(k);
  return seen;
}

/** Tổng `of` của mọi đường dẫn dưới từng nút; nút dùng chung chỉ tính một lần. */
export function sumOver(of: (item: Item) => number): (n: WalkNode) => number {
  const done = new Map<WalkNode, number>();
  const sum = (n: WalkNode): number => {
    const known = done.get(n);
    if (known !== undefined) return known;
    const total = n.items.reduce((t, i) => t + of(i), 0) + n.kids.reduce((t, k) => t + sum(k), 0);
    done.set(n, total);
    return total;
  };
  return sum;
}
