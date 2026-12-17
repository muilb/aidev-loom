/**
 * Dò mục tiêu của một lệnh shell từ kết quả lex (02 §7.3, AC-06-17; mang từ spike S2): đối số trông như đường dẫn,
 * redirect (đọc / ghi), `cd` / `Set-Location` / `pushd` đổi cwd cho lệnh sau, trình thông dịch shell lồng nhau
 * (`bash -c`, `powershell -Command`, `cmd /c`, lex đệ quy) và code inline (`node -e`, `python -c`…).
 */
import { lexShell, type Dialect } from './lex.ts';

export interface ShellTarget {
  raw: string;
  /** cwd lúc dùng, sau các `cd` trước đó; `''` = cwd của lần gọi tool. */
  cwd: string;
  write: boolean;
}

export interface ShellTargets {
  paths: ShellTarget[];
  /** Code inline của trình thông dịch không phải shell (JS / Python / …). */
  inline: { interp: string; code: string }[];
  /** Thứ không phân tích được (EncodedCommand, `$(…)` trong đường dẫn, biến lạ…). */
  opaque: string[];
}

/**
 * Trình thông dịch: `short` = chữ cái cờ ngắn mang lệnh / code (nhận cả cờ gộp `-lc`, `-pe`, `-Bc`); `stuck` = cho phép
 * code dính sau cờ (`python -c"…"`, `cmd /c"…"`); `long` = cờ dài (`--eval`, `--eval=…`); `sub` = lệnh con (`deno eval`).
 */
interface Interp {
  kind: 'shell' | 'code';
  dialect?: Dialect;
  short: string;
  stuck?: boolean;
  long?: string[];
  sub?: string;
}
const INTERP: Record<string, Interp> = {
  bash: { kind: 'shell', dialect: 'bash', short: 'c', stuck: true },
  sh: { kind: 'shell', dialect: 'bash', short: 'c', stuck: true },
  zsh: { kind: 'shell', dialect: 'bash', short: 'c', stuck: true },
  dash: { kind: 'shell', dialect: 'bash', short: 'c', stuck: true },
  node: { kind: 'code', short: 'ep', long: ['--eval', '--print'] },
  nodejs: { kind: 'code', short: 'ep', long: ['--eval', '--print'] },
  python: { kind: 'code', short: 'c', stuck: true },
  py: { kind: 'code', short: 'c', stuck: true },
  perl: { kind: 'code', short: 'eE', stuck: true },
  ruby: { kind: 'code', short: 'e', stuck: true },
  deno: { kind: 'code', short: '', sub: 'eval' },
  bun: { kind: 'code', short: 'e', long: ['--eval', '--print'] },
};
/** Tham số của powershell / pwsh nhận giá trị (để bỏ qua khi tìm đối số vị trí). */
const PS_VALUE_PARAMS = ['-executionpolicy', '-ep', '-windowstyle', '-workingdirectory', '-wd', '-configurationname', '-outputformat', '-inputformat', '-version', '-psconsolefile', '-settingsfile', '-custompipename'];
const CD = new Set(['cd', 'set-location', 'sl', 'chdir', 'pushd', 'push-location']);
const SENSITIVE_WORD = /(^|[\\/])(\.env[^\\/]*|id_[a-z0-9]+|[^\\/]+\.(pem|key|pfx|p12)|\.git-credentials|\.npmrc|credentials(\.json)?|auth\.json)$/i;
const DEV_NULL = /^(\/dev\/(null|stdout|stderr)|nul|\$null)$/i;
const ENV_REF = /\$\{?(env:)?([A-Za-z_][A-Za-z0-9_]*)\}?|%([A-Za-z_][A-Za-z0-9_]*)%/g;
const MAX_DEPTH = 4;

function progName(w: string): string {
  const b = w.replace(/\\/g, '/').split('/').pop() ?? w;
  return b.toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, '');
}

/** Tên gốc của trình thông dịch có phiên bản / hậu tố: `python3.12`, `node22`, `pwsh-preview`, `bash5.2` → tên gốc. */
function interpBase(name: string): string {
  return /^([a-z]+?)(\d[\d.]*)?(-[a-z]+)?$/.exec(name)?.[1] ?? name;
}

/** Một từ có phải đường dẫn không (best-effort). Option `--x=path` → lấy phần sau `=`. */
export function pathLike(w: string): string | null {
  const v = /^-{1,2}[\w-]+[=:](.+)$/.exec(w)?.[1] ?? w;
  if (v.startsWith('-') || /^[a-z][\w+.-]*:\/\//i.test(v)) return null;
  if (/[\\/]/.test(v) || v.startsWith('~') || v.startsWith('.') || /^[a-z]:/i.test(v)) return v;
  return SENSITIVE_WORD.test(v) ? v : null;
}

/** Thay biến môi trường đã biết (khoá chữ hoa); còn biến lạ → null. */
export function expandVars(w: string, vars: Readonly<Record<string, string>>): string | null {
  let bad = false;
  const out = w.replace(ENV_REF, (_m, _e, a: string | undefined, b: string | undefined) => {
    const v = vars[(a ?? b ?? '').toUpperCase()];
    if (v === undefined) bad = true;
    return v ?? '';
  });
  return bad ? null : out;
}

/** Đường dẫn tuyệt đối theo chữ: `~`, `/`, `\`, `C:`. */
export function isAbsolute(p: string): boolean {
  return /^(~|[a-z]:|[\\/])/i.test(p);
}

interface Walk {
  cwd: string;
  vars: Readonly<Record<string, string>>;
  out: ShellTargets;
  depth: number;
}

function addPath(raw: string, w: Walk, write = false): void {
  if (DEV_NULL.test(raw)) return;
  if (raw.includes('\u0000')) {
    w.out.opaque.push(`substitution trong đường dẫn: ${raw.split('\u0000').join('$(…)')}`);
    return;
  }
  // Chốt an toàn: "đường dẫn" chứa dấu nháy / `;` / backtick, hoặc đường dẫn tương đối chứa khoảng trắng / ngoặc, thường
  // là code của một trình thông dịch chưa nhận ra → không phân tích được (deny), không để lõi ghép thành đường dẫn trong worktree.
  if (/['"`;]/.test(raw) || (!isAbsolute(raw) && /[\s()]/.test(raw))) {
    w.out.opaque.push(`từ trông như đường dẫn nhưng giống code: ${raw.slice(0, 80)}`);
    return;
  }
  const v = expandVars(raw, w.vars);
  if (v === null) w.out.opaque.push(`biến không giải được: ${raw}`);
  else w.out.paths.push({ raw: v, cwd: w.cwd, write });
}

/** Vị trí lệnh / code sau cờ: `{at}` = từ thứ `at`; `{code}` = code dính trong chính từ đó. */
type Found = { at: number } | { code: string; i: number } | null;

function findShort(words: readonly string[], it: Interp): Found {
  for (const [i, w] of words.entries()) {
    if (it.long) {
      const eq = it.long.find((l) => w.toLowerCase().startsWith(`${l}=`));
      if (eq) return { code: w.slice(eq.length + 1), i };
      if (it.long.includes(w.toLowerCase())) return { at: i + 1 };
    }
    if (it.sub !== undefined && w === it.sub) return { at: i + 1 };
    const m = /^-([A-Za-z]+)(.*)$/s.exec(w);
    if (!m || w.startsWith('--')) continue;
    const letters = m[1] ?? '';
    const k = [...letters].findIndex((c) => it.short.includes(c));
    if (k < 0) continue;
    const rest = letters.slice(k + 1) + (m[2] ?? '');
    // Cờ gộp toàn chữ (`-lc`, `-pe`, `-ce`) → lệnh ở từ kế; có ký tự khác chữ → code dính (`-c"print(…)"`).
    if (rest === '' || !it.stuck || /^[A-Za-z]+$/.test(rest)) return { at: i + 1 };
    return { code: rest, i };
  }
  return null;
}

/** powershell / pwsh: `-Command` (cả viết tắt), `-File`, hoặc đối số vị trí đầu tiên → coi như `-Command`. */
function findPowerShell(words: readonly string[]): Found {
  for (let i = 0; i < words.length; i++) {
    const x = (words[i] ?? '').toLowerCase();
    if (!x.startsWith('-')) return { at: i };
    if (x.length >= 2 && '-command'.startsWith(x)) return { at: i + 1 };
    if (x.length >= 2 && '-file'.startsWith(x)) return null;
    if (PS_VALUE_PARAMS.some((p) => p === x || (x.length >= 4 && p.startsWith(x)))) i++;
  }
  return null;
}

function findCmd(words: readonly string[]): Found {
  for (const [i, w] of words.entries()) {
    const m = /^\/([ck])(.*)$/is.exec(w);
    if (m) return m[2] ? { code: m[2], i } : { at: i + 1 };
  }
  return null;
}

/** Lệnh lồng / code inline của trình thông dịch; trả `true` nếu đã xử lý (không xét đối số như đường dẫn nữa). */
function handleInterp(name: string, words: string[], w: Walk): boolean {
  const lower = words.map((x) => x.toLowerCase());
  const base = interpBase(name);
  if ((base === 'powershell' || base === 'pwsh') && lower.some((x) => x.startsWith('-enc') || x === '-e' || x === '-ec')) {
    w.out.opaque.push(`${name} -EncodedCommand`);
    return true;
  }
  const isPs = base === 'powershell' || base === 'pwsh';
  const it = INTERP[base];
  const found = isPs ? findPowerShell(words) : base === 'cmd' ? findCmd(words) : it ? findShort(words, it) : null;
  if (!found) return false;
  const shell = isPs || base === 'cmd' || it?.kind === 'shell';
  const code = 'code' in found ? found.code : shell ? words.slice(found.at).join(' ') : (words[found.at] ?? '');
  if (shell) {
    walk(code, isPs || base === 'cmd' ? 'powershell' : (it?.dialect ?? 'bash'), { ...w, depth: w.depth + 1 });
    return true;
  }
  w.out.inline.push({ interp: name, code });
  // Đối số còn lại của code inline (`perl -ne '…' file`) vẫn là đường dẫn.
  const skip = 'code' in found ? found.i : found.at;
  for (const [i, a] of words.entries()) {
    const p = i === skip ? null : pathLike(a);
    if (p) addPath(p, w);
  }
  return true;
}

function changeDir(args: string[], w: Walk): void {
  const dest = args.find((a) => !a.startsWith('-')) ?? '~';
  addPath(dest, w);
  const v = expandVars(dest, w.vars);
  if (v !== null) w.cwd = isAbsolute(v) || w.cwd === '' ? v : `${w.cwd}/${v}`;
}

function walk(src: string, dialect: Dialect, w: Walk): void {
  if (w.depth > MAX_DEPTH) {
    w.out.opaque.push('lồng quá sâu');
    return;
  }
  const lx = lexShell(src, dialect);
  for (const s of lx.substitutions) walk(s, dialect, { ...w, depth: w.depth + 1 });
  for (const seg of lx.segments) {
    for (const r of seg.redirects) addPath(r.target, w, r.write);
    const [prog, ...args] = seg.words;
    if (prog === undefined) continue;
    const name = progName(prog);
    if (CD.has(name)) {
      changeDir(args, w);
      continue;
    }
    if (pathLike(prog)) addPath(prog, w);
    if (handleInterp(name, args, w)) continue;
    for (const a of args) {
      const p = pathLike(a);
      if (p) addPath(p, w);
    }
  }
}

/** Dò mục tiêu của một lệnh shell. `vars`: biến môi trường biết trước (HOME, USERPROFILE, APPDATA…), khoá chữ hoa. */
export function extractShellTargets(command: string, dialect: Dialect, vars: Readonly<Record<string, string>>): ShellTargets {
  const out: ShellTargets = { paths: [], inline: [], opaque: [] };
  walk(command, dialect, { cwd: '', vars, out, depth: 0 });
  return out;
}

/** Code inline có dấu hiệu đọc file / gọi process (JS, Python, PowerShell…). */
export function inlineReadsFiles(code: string): boolean {
  return /readFile|createReadStream|openSync|\bopen\s*\(|fs\.|require\(['"](node:)?fs|child_process|execSync|spawn|subprocess|os\.system|Path\(|pathlib|Get-Content|\[IO\.File\]/i.test(code);
}

/** Code inline nhắc tới mục nhạy cảm built-in (dùng khi `readScope: unrestricted`). */
export function inlineMentionsSensitive(code: string): boolean {
  return /\.ssh|\.aws|\.azure|id_rsa|id_ed25519|\.env\b|credentials|\.npmrc|auth\.json|\.git-credentials/i.test(code);
}
