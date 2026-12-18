// `requires` của `.aidev/project.yaml` (02 §3.9b, F12 R2c; T-12-44): dải semver kiểu npm, viết tay để `service-config`
// không thêm dependency. Hỗ trợ: so sánh `<`, `<=`, `>`, `>=`, `=`, `^`, `~`, x-range (`2`, `2.1`, `2.x`, `*`), dải gạch
// nối (`1.2 - 2`), `||`. Cú pháp khác → không hiểu → coi là KHÔNG thoả (02 §3.9b: không âm thầm bỏ ràng buộc).
// Bản pre-release (`2.1.0-beta`) nhỏ hơn bản phát hành cùng số và không thoả cận trên `<` của chính số đó; khác npm ở chỗ
// không giới hạn pre-release theo bộ số.

type Tuple = [number, number, number];
interface Ver { t: Tuple; pre: string[] }
type Op = '<' | '<=' | '>' | '>=' | '=';
interface Cmp { op: Op; v: Ver }

// Số không có số 0 đầu (`02` sai, như npm).
const FULL = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const PARTIAL = /^v?(0|[1-9]\d*|[xX*])(?:\.(0|[1-9]\d*|[xX*]))?(?:\.(0|[1-9]\d*|[xX*]))?$/;

/** `"2.1.0"`, `"2.1.0-beta.1"` → phiên bản; sai cú pháp → null. */
export function parseVersion(s: string): Ver | null {
  const m = FULL.exec(s.trim());
  if (!m) return null;
  return { t: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split('.') : [] };
}

function comparePre(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return (a.length === 0 ? 1 : 0) - (b.length === 0 ? 1 : 0);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i];
    const y = b[i];
    if (x === undefined || y === undefined) return x === undefined ? -1 : 1;
    if (x === y) continue;
    const nx = /^\d+$/.test(x);
    const ny = /^\d+$/.test(y);
    if (nx && ny) return Number(x) - Number(y);
    if (nx !== ny) return nx ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

export function compareVersions(a: Ver, b: Ver): number {
  for (let i = 0; i < 3; i++) if (a.t[i] !== b.t[i]) return (a.t[i] ?? 0) - (b.t[i] ?? 0);
  return comparePre(a.pre, b.pre);
}

const v = (t: Tuple): Ver => ({ t, pre: [] });

/** Phần số của một mục: số các thành phần đã ghi (dừng ở `x` / `*` đầu tiên); `full` khi là phiên bản đầy đủ. */
function partial(s: string): { n: number[]; full: Ver | null } | null {
  const full = parseVersion(s);
  if (full) return { n: [...full.t], full };
  const m = PARTIAL.exec(s);
  if (!m) return null;
  const n: number[] = [];
  let wild = false;
  for (const p of [m[1], m[2], m[3]]) {
    if (p === undefined) break;
    const isNum = /^\d+$/.test(p);
    // Sau `x` / `*` không được có số (`x.1`, `2.x.3`): npm coi là sai cú pháp; nhận thì ràng buộc biến mất không báo.
    if (wild && isNum) return null;
    if (isNum) n.push(Number(p));
    else wild = true;
  }
  return { n, full: null };
}

/** Bản đầu tiên lớn hơn mọi bản khớp phần đã ghi: `1.2` → `1.3.0`, `1` → `2.0.0`. */
function bump(n: number[]): Ver {
  const [a = 0, b = 0, c = 0] = n;
  if (n.length === 1) return v([a + 1, 0, 0]);
  if (n.length === 2) return v([a, b + 1, 0]);
  return v([a, b, c + 1]);
}
const floor = (n: number[]): Ver => v([n[0] ?? 0, n[1] ?? 0, n[2] ?? 0]);

function caret(p: { n: number[]; full: Ver | null }): Cmp[] {
  const lo: Cmp = { op: '>=', v: p.full ?? floor(p.n) };
  const [a = 0, b = 0] = p.n;
  if (p.n.length === 0) return [];
  if (a > 0 || p.n.length === 1) return [lo, { op: '<', v: v([a + 1, 0, 0]) }];
  if (b > 0 || p.n.length === 2) return [lo, { op: '<', v: v([0, b + 1, 0]) }];
  return [lo, { op: '<', v: bump(p.n) }];
}

/** Một mục của dải → các so sánh (AND); không hiểu → null. */
function desugar(tok: string): Cmp[] | null {
  const m = /^(<=|>=|<|>|=|\^|~)?(.+)$/.exec(tok);
  const op = m?.[1] ?? '';
  const p = m?.[2] === undefined ? null : partial(m[2]);
  if (!p) return null;
  const { n, full } = p;
  if (n.length === 0) return op === '<' || op === '>' ? null : [];
  if (full && (op === '' || op === '=' || op === '<' || op === '<=' || op === '>' || op === '>=')) return [{ op: op === '' ? '=' : op, v: full }];
  switch (op) {
    case '^': return caret(p);
    case '~': return [{ op: '>=', v: full ?? floor(n) }, { op: '<', v: n.length === 1 ? bump(n) : bump(n.slice(0, 2)) }];
    case '>=': return [{ op: '>=', v: floor(n) }];
    case '>': return [{ op: '>=', v: bump(n) }];
    case '<': return [{ op: '<', v: floor(n) }];
    case '<=': return [{ op: '<', v: bump(n) }];
    default: return [{ op: '>=', v: floor(n) }, { op: '<', v: bump(n) }];
  }
}

function hyphen(a: string, b: string): Cmp[] | null {
  const lo = partial(a);
  const hi = partial(b);
  if (!lo || !hi) return null;
  const out: Cmp[] = [{ op: '>=', v: lo.full ?? floor(lo.n) }];
  if (hi.full) out.push({ op: '<=', v: hi.full });
  else if (hi.n.length > 0) out.push({ op: '<', v: bump(hi.n) });
  return out;
}

/** Một bộ (các mục cách nhau bởi khoảng trắng, AND) → các so sánh; không hiểu → null. */
function parseSet(set: string): Cmp[] | null {
  // Bộ rỗng (`"||"`, `">=2 ||"`, chuỗi trống): npm coi như `*` (mọi bản thoả), ở đây coi là không hiểu (không nới ngầm).
  if (set.trim() === '') return null;
  const toks = set.replace(/(<=|>=|<|>|=|\^|~)\s+/g, '$1').trim().split(/\s+/).filter((t) => t !== '');
  const out: Cmp[] = [];
  for (let i = 0; i < toks.length; i++) {
    const tok = toks[i] ?? '';
    if (tok === '-') return null;
    const next = toks[i + 1];
    const cmps = next === '-' ? hyphen(tok, toks[i + 2] ?? '') : desugar(tok);
    if (!cmps) return null;
    if (next === '-') i += 2;
    out.push(...cmps);
  }
  return out;
}

function test(ver: Ver, c: Cmp): boolean {
  // Cận trên `<X` (X không phải pre-release) không nhận pre-release của chính X: `<3` / `^2` / `2.x` từ chối `3.0.0-beta` (như npm).
  if (c.op === '<' && c.v.pre.length === 0 && ver.pre.length > 0 && ver.t.every((x, i) => x === c.v.t[i])) return false;
  const d = compareVersions(ver, c.v);
  return c.op === '<' ? d < 0 : c.op === '<=' ? d <= 0 : c.op === '>' ? d > 0 : c.op === '>=' ? d >= 0 : d === 0;
}

/**
 * Phiên bản app có thoả dải không. `version` không đọc được (headless, `unknown`) hoặc dải không hiểu → `false`
 * (chặn tạo session của project đó, AC-12-27; project khác không ảnh hưởng).
 */
export function satisfiesRange(version: string | undefined, range: string): boolean {
  const ver = version === undefined ? null : parseVersion(version);
  if (!ver) return false;
  const sets = range.split('||').map(parseSet);
  if (sets.some((s) => s === null)) return false;
  return sets.some((s) => s !== null && s.every((c) => test(ver, c)));
}

/** Dải có cú pháp hiểu được không (để báo `problems`). */
export function validRange(range: string): boolean {
  return range.split('||').every((s) => parseSet(s) !== null);
}
