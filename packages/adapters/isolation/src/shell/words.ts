/**
 * Xử lý một từ trước khi xét như đường dẫn (review #211): mở biến (biến môi trường biết trước + biến gán trong chính
 * lệnh), brace expansion của bash, và glob. Best-effort (02 §7.3): mục đích là không để dạng viết khác của cùng một
 * đường dẫn nhạy cảm lọt qua, chấp nhận từ chối nhầm (fail-closed).
 */
import { LITERAL_DOLLAR, type Dialect } from './lex.ts';

export { LITERAL_DOLLAR };

/** Tham chiếu biến theo phương ngữ; tên nằm ở nhóm 1, 2 hoặc 3. */
const REF: Record<Dialect, RegExp> = {
  bash: /\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/g,
  // `%VAR%` chỉ được mở ở cmd và PowerShell (bash giữ nguyên: `date +%Y%m%d`).
  powershell: /\$(?:\{(?:env:)?([A-Za-z_]\w*)\}|(?:env:)?([A-Za-z_]\w*))|%([A-Za-z_]\w*)%/gi,
  // `!VAR!`: delayed expansion của `cmd /v:on`.
  cmd: /%([A-Za-z_]\w*)%|!([A-Za-z_]\w*)!/g,
};
/**
 * Dạng biến không mở tĩnh được → không phân tích được: bash `${…}` khác `${NAME}` (toán tử `${HOME%/}`, `${HOME//x/y}`,
 * `${HOME,,}`, gián tiếp `${!h}`) và tham số đặc biệt (`$1`, `$@`, `$?`…); PowerShell `${…}` khác `${NAME}` / `${env:NAME}`.
 */
const BAD_REF: Record<Dialect, RegExp | null> = {
  bash: /\$\{(?![A-Za-z_]\w*\})|\$[0-9@*#?$!-]/,
  powershell: /\$\{(?!(?:env:)?[A-Za-z_]\w*\})/i,
  // `%x:~0,3%`, `%x:a=b%`: cắt / thay chuỗi.
  cmd: /%\w+:[~\w*][^%]*%|!\w+:[~\w*][^!]*!/,
};
/** Biến tự động của PowerShell: từ nhắc tới chúng không phải đường dẫn tĩnh (`$_.FullName`, `$true`, `$?`, `$$`). */
const PS_AUTO = new Set(['_', 'PSITEM', 'TRUE', 'FALSE', 'NULL', 'ARGS', 'INPUT', 'LASTEXITCODE', 'MATCHES', 'ERROR', 'HOST', 'THIS']);
const MAX_VALUES = 64;

/**
 * Biến gán trong lệnh (`X=…`, `export X=…`, `$x = …`, `for X in …`): giá trị đã mở; nhiều giá trị = biến vòng `for`
 * (mỗi lần dùng xét đủ từng giá trị); `null` = không tĩnh (`read x`, `x=$(…)`, giá trị có biến lạ).
 */
export type LocalVars = Map<string, string | readonly string[] | null>;

export type Expanded = { values: string[] } | { error: string };

export function hasVarRef(w: string, dialect: Dialect): boolean {
  return new RegExp(REF[dialect]).test(w) || (BAD_REF[dialect]?.test(w) ?? false);
}

/** Từ nhắc tới biến tự động PowerShell → không phải đường dẫn. */
export function mentionsPsAuto(w: string, dialect: Dialect): boolean {
  if (dialect !== 'powershell') return false;
  if (/\$[?$^]/.test(w)) return true;
  for (const m of w.matchAll(new RegExp(REF.powershell))) {
    if (!/^\$\{?env:/i.test(m[0]) && PS_AUTO.has((m[1] ?? m[2] ?? '').toUpperCase())) return true;
  }
  return false;
}

/**
 * Mở biến: biến gán trong lệnh trước, rồi biến môi trường biết trước (khoá chữ hoa); `$PWD` = cwd. Biến nhiều giá trị
 * → mọi tổ hợp (tối đa `MAX_VALUES`). Biến lạ, gán không tĩnh, dạng không mở tĩnh được → `error`.
 */
export function expandAll(w: string, dialect: Dialect, vars: Readonly<Record<string, string>>, local: LocalVars): Expanded {
  const bad = BAD_REF[dialect]?.exec(w);
  if (bad) return { error: `khai triển biến không phân tích được (${bad[0]}…)` };
  let outs = [''];
  let last = 0;
  for (const m of w.matchAll(new RegExp(REF[dialect]))) {
    const key = (m[1] ?? m[2] ?? m[3] ?? '').toUpperCase();
    const v = local.has(key) ? local.get(key) : key === 'PWD' ? '.' : vars[key];
    if (v === undefined || v === null) return { error: `biến không giải được: ${m[0]}` };
    const lit = w.slice(last, m.index);
    last = m.index + m[0].length;
    const vs = typeof v === 'string' ? [v] : v;
    outs = outs.flatMap((o) => vs.map((x) => o + lit + x));
    if (outs.length > MAX_VALUES) return { error: `biến có quá nhiều giá trị: ${m[0]}` };
  }
  const tail = w.slice(last);
  return { values: outs.map((o) => o + tail) };
}

/** Một giá trị tĩnh duy nhất, hoặc `null` (biến lạ / nhiều giá trị). */
export function expandWith(w: string, dialect: Dialect, vars: Readonly<Record<string, string>>, local: LocalVars): string | null {
  const r = expandAll(w, dialect, vars, local);
  return 'values' in r && r.values.length === 1 ? (r.values[0] ?? null) : null;
}

/** Gán biến bash `NAME=value` / PowerShell `$NAME=value` (`$env:NAME=value`) trong một từ. */
export function assignment(w: string, dialect: Dialect): { name: string; value: string } | null {
  const m = dialect === 'powershell' ? /^\$(?:env:)?([A-Za-z_]\w*)=(.*)$/is.exec(w) : /^([A-Za-z_]\w*)=(.*)$/s.exec(w);
  return m ? { name: (m[1] ?? '').toUpperCase(), value: m[2] ?? '' } : null;
}

const MAX_BRACE = 64;

/** Brace expansion của bash (`{a,b}`, lồng nhiều nhóm); quá `MAX_BRACE` kết quả → null. Không có `,` → giữ nguyên. */
export function expandBraces(w: string): string[] | null {
  const open = w.indexOf('{');
  if (open < 0) return [w];
  let depth = 0;
  let close = -1;
  const commas: number[] = [];
  for (let i = open; i < w.length; i++) {
    if (w[i] === '{') depth++;
    else if (w[i] === '}' && --depth === 0) {
      close = i;
      break;
    } else if (w[i] === ',' && depth === 1) commas.push(i);
  }
  if (close < 0) return [w];
  const head = w.slice(0, open);
  const tail = w.slice(close + 1);
  if (commas.length === 0) {
    const rest = expandBraces(tail);
    return rest && rest.map((r) => w.slice(0, close + 1) + r);
  }
  const cuts = [open, ...commas, close];
  const out: string[] = [];
  for (let k = 0; k + 1 < cuts.length; k++) {
    const sub = expandBraces(head + w.slice((cuts[k] ?? 0) + 1, cuts[k + 1]) + tail);
    if (!sub) return null;
    out.push(...sub);
    if (out.length > MAX_BRACE) return null;
  }
  return out;
}

const GLOB = /[*?]|\[[^\]]+\]/;

export function hasGlob(w: string): boolean {
  return GLOB.test(w);
}

/** Tên có thể khớp mục nhạy cảm (02 §7.3 bước 2 + `.env*`, `*.pem`…): thư mục ở đoạn giữa, file / thư mục ở đoạn cuối. */
const DIR_NAMES = ['.ssh', '.aws', '.azure', '.config', '.claude', '.gnupg'];
const PARENT_DIRS: Record<string, string> = { gh: '.config', 'github cli': 'roaming' };
const FILE_NAMES = [
  ...DIR_NAMES, '.env', '.env.local', 'x.pem', 'x.key', 'x.pfx', 'x.p12', '.git-credentials', '.npmrc', '.credentials.json',
  'id_rsa', 'id_ed25519', 'id_ecdsa', 'credentials', 'credentials.json', 'auth.json',
];

export function segmentRegex(seg: string): RegExp {
  let re = '';
  for (let i = 0; i < seg.length; i++) {
    const c = seg[i] ?? '';
    if (c === '*') re += '.*';
    else if (c === '?') re += '.';
    else if (c === '[') {
      const e = seg.indexOf(']', i + 1);
      if (e < 0) re += '\\[';
      else {
        re += `[${seg.slice(i + 1, e).replace(/^!/, '^').replace(/\\/g, '\\\\')}]`;
        i = e;
      }
    } else re += c.replace(/[.+^${}()|\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`, 'i');
}

/** bash không cho `*` / `?` khớp tên bắt đầu bằng `.` (trừ khi đoạn glob cũng bắt đầu bằng `.`); PowerShell thì có. */
function segMatches(seg: string, name: string, dialect: Dialect): boolean {
  if (dialect === 'bash' && name.startsWith('.') && !seg.startsWith('.')) return false;
  return segmentRegex(seg).test(name);
}

/**
 * Glob trong đường dẫn: phần cố định trước đoạn glob đầu (đọc như đường dẫn) và có đoạn nào từ đó về sau có thể khớp
 * tên nhạy cảm không. Đoạn literal sau glob cũng xét (`~/*\/id_rsa`).
 */
export function globTargets(p: string, dialect: Dialect): { base: string; sensitive: string | null } {
  const segs = p.replace(/\\/g, '/').split('/');
  const i = segs.findIndex((s) => hasGlob(s));
  const base = i <= 0 ? (i === 0 && /^[a-z]:/i.test(segs[0] ?? '') ? `${(segs[0] ?? '').slice(0, 2)}/` : '.') : segs.slice(0, i).join('/') || '/';
  for (let k = Math.max(i, 0); k < segs.length; k++) {
    const seg = segs[k] ?? '';
    const last = k === segs.length - 1;
    const prev = (segs[k - 1] ?? '').toLowerCase();
    const names = [...(last ? FILE_NAMES : DIR_NAMES), ...Object.keys(PARENT_DIRS).filter((n) => PARENT_DIRS[n] === prev || hasGlob(prev))];
    const hit = names.find((n) => segMatches(seg, n, dialect));
    if (hit) return { base, sensitive: hit };
  }
  return { base, sensitive: null };
}

/**
 * Giá trị đã mở của một đối số (biến, brace expansion của bash), quote `$` trả lại thành `$`; `null` = không tĩnh
 * (`$(…)`, biến lạ, dạng không mở tĩnh được, PowerShell `@splat`). Dùng để so cờ sau khi shell mở (`git.ts`).
 */
export function expandArg(a: string, dialect: Dialect, vars: Readonly<Record<string, string>>, local: LocalVars): string[] | null {
  if (a.includes('\u0000') || (dialect === 'powershell' && /^@[A-Za-z_{]/.test(a))) return null;
  const r = expandAll(a, dialect, vars, local);
  if ('error' in r) return null;
  const out: string[] = [];
  for (const v of r.values) {
    const alts = dialect === 'bash' ? expandBraces(v) : [v];
    if (!alts) return null;
    out.push(...alts.map((x) => x.replaceAll(LITERAL_DOLLAR, '$')));
  }
  return out;
}

/** Giá trị đã mở của một đối số; `null` = không tĩnh. */
export type ExpandArg = (a: string) => readonly string[] | null;
