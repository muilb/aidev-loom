/**
 * Dò mục tiêu của một lệnh shell từ kết quả lex (02 §7.3, AC-06-17; mang từ spike S2): đối số trông như đường dẫn,
 * redirect (đọc / ghi), `cd` / `Set-Location` / `pushd` đổi cwd cho lệnh sau, trình thông dịch shell lồng nhau
 * (`bash -c`, `powershell -Command`, `cmd /c`, lex đệ quy) và code inline (`node -e`, `python -c`…).
 */
import { LITERAL_DOLLAR, lexShell, type Dialect } from './lex.ts';
import { assignment, expandBraces, expandWith, globTargets, hasGlob, hasVarRef, mentionsPsAuto, type LocalVars } from './words.ts';

export interface ShellTarget {
  raw: string;
  /** cwd lúc dùng, sau các `cd` trước đó; `''` = cwd của lần gọi tool. */
  cwd: string;
  write: boolean;
  /** Lệnh đọc đệ quy: lõi kiểm như Grep (thư mục chứa mục nhạy cảm → deny). */
  search?: true;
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
/** Lệnh chỉ liệt kê / xoá / tạo, không đọc nội dung: glob chỉ xét phần thư mục cố định. */
const LIST_ONLY = new Set(['ls', 'dir', 'gci', 'get-childitem', 'rm', 'rmdir', 'rd', 'del', 'erase', 'remove-item', 'ri', 'mkdir', 'md', 'new-item', 'ni', 'touch', 'du', 'stat', 'test-path']);
/** Lệnh khai biến của bash: đối số `NAME=value` là phép gán. */
const DECLARE = new Set(['export', 'declare', 'local', 'readonly', 'typeset']);
/** Lệnh con git có `-m <message>` (message không phải đường dẫn). */
const GIT_MESSAGE = new Set(['commit', 'tag', 'merge', 'stash', 'notes']);
/** Lệnh luôn đọc đệ quy thư mục đối số. */
const ALWAYS_RECURSIVE = new Set(['rg', 'find', 'tar', 'zip', '7z', 'robocopy', 'xcopy', 'rsync', 'compress-archive']);
/** Cờ đệ quy (`-r`, `-rn`, `-R`, `-a` của cp, `--recursive`, `-Recurse`). Bắt thừa chỉ làm kiểm chặt hơn. */
const RECURSE_FLAG = /^(-[a-zA-Z]*[rRa][a-zA-Z]*|--recursive|--archive)$/;
/** PowerShell: lệnh in ra được nhận biểu thức con `(…)` làm đối số; lệnh khác → không phân tích được. */
const PS_PRINT = new Set(['echo', 'write', 'write-output', 'write-host', 'write-verbose', 'write-error', 'write-warning']);
const URL_RE = /^[a-z][\w+.-]+:\/\//i;
const MAX_DEPTH = 4;

function progName(w: string): string {
  const b = w.replace(/\\/g, '/').split('/').pop() ?? w;
  return b.toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, '');
}

/** Tên gốc của trình thông dịch có phiên bản / hậu tố: `python3.12`, `node22`, `pwsh-preview`, `bash5.2` → tên gốc. */
function interpBase(name: string): string {
  return /^([a-z]+?)(\d[\d.]*)?(-[a-z]+)?$/.exec(name)?.[1] ?? name;
}

/**
 * Một từ có phải đường dẫn không (best-effort). Option `--x=path` / `-d@path` → phần sau; `@path` (curl, `-d @file`)
 * → bỏ `@`; `file:///C:/x` → `C:/x`; URL khác không phải đường dẫn (scheme một chữ cái là ổ đĩa: `C://x`). Từ có glob
 * (`*`, `?`, `[…]`) là đường dẫn theo cwd.
 */
export function pathLike(w: string): string | null {
  let v = /^-{1,2}[\w-]+[=:](.+)$/.exec(w)?.[1] ?? /^-[A-Za-z]+(@.+)$/.exec(w)?.[1] ?? w;
  if (v.startsWith('@')) v = v.slice(1);
  if (/^file:\/\//i.test(v)) {
    const f = v.slice(7);
    return (/^\/[a-z]:/i.test(f) ? f.slice(1) : f) || null;
  }
  if (v.startsWith('-') || URL_RE.test(v)) return null;
  if (/[\\/]/.test(v) || v.startsWith('~') || v.startsWith('.') || /^[a-z]:/i.test(v) || hasGlob(v)) return v;
  return SENSITIVE_WORD.test(v) ? v : null;
}

/** Đường dẫn tuyệt đối theo chữ: `~`, `/`, `\`, `C:`. */
export function isAbsolute(p: string): boolean {
  return /^(~|[a-z]:|[\\/])/i.test(p);
}

interface Walk {
  cwd: string;
  vars: Readonly<Record<string, string>>;
  /** Biến gán trong chính lệnh (dùng chung cho lệnh lồng: chặt hơn shell thật, không lỏng hơn). */
  local: LocalVars;
  dialect: Dialect;
  out: ShellTargets;
  depth: number;
}

const shown = (s: string): string => s.replaceAll(LITERAL_DOLLAR, '$');

/** Mở biến; biến lạ → ghi opaque, trả null. */
function expandOrOpaque(raw: string, w: Walk): string | null {
  const v = expandWith(raw, w.dialect, w.vars, w.local);
  if (v === null) w.out.opaque.push(`biến không giải được: ${shown(raw)}`);
  return v;
}

type Access = 'read' | 'write' | 'search';

function addPath(raw: string, w: Walk, access: Access = 'read'): void {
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
  const v = expandOrOpaque(raw, w);
  // `C://x` → `C:/x` (Git Bash đọc được dạng hai gạch).
  if (v === null) return;
  w.out.paths.push({ raw: shown(v).replace(/^([a-z]:)[\\/]{2,}/i, '$1/'), cwd: w.cwd, write: access === 'write', ...(access === 'search' ? { search: true as const } : {}) });
}

/**
 * Một đối số: mở biến (biến lạ → opaque), brace expansion (bash), rồi xét như đường dẫn. Glob: có thể khớp tên nhạy
 * cảm → opaque (trừ lệnh chỉ liệt kê / xoá), không thì đọc phần thư mục cố định.
 */
function considerWord(a: string, w: Walk, o: { listOnly?: boolean; search?: boolean } = {}): void {
  const access: Access = o.search ? 'search' : 'read';
  if (mentionsPsAuto(a, w.dialect)) return;
  let word = a;
  if (hasVarRef(a, w.dialect)) {
    const v = expandOrOpaque(a, w);
    if (v === null) return;
    word = v;
  }
  const alts = w.dialect === 'bash' && word.includes('{') ? expandBraces(word) : [word];
  if (!alts) {
    w.out.opaque.push(`brace expansion quá lớn: ${shown(word).slice(0, 80)}`);
    return;
  }
  for (const x of alts) {
    const p = pathLike(x);
    if (!p) continue;
    if (!hasGlob(p)) {
      addPath(p, w, access);
      continue;
    }
    const g = globTargets(p, w.dialect);
    if (g.sensitive && !o.listOnly) w.out.opaque.push(`glob có thể khớp mục nhạy cảm (${g.sensitive}): ${shown(p).slice(0, 80)}`);
    else addPath(g.base, w, access);
  }
}

/** Gán biến: giá trị cũng là một đối số (xét như đường dẫn); giữ giá trị đã mở cho `$NAME` về sau. */
function assign(a: { name: string; value: string }, w: Walk): void {
  considerWord(a.value, w);
  w.local.set(a.name, a.value.includes('\u0000') ? null : expandWith(a.value, w.dialect, w.vars, w.local));
}

/** Chỉ số đối số của git không phải đường dẫn: message sau `-m` / `--message` (commit, tag, merge…). */
function gitSkip(args: readonly string[]): Set<number> {
  const skip = new Set<number>();
  if (!args.some((a) => GIT_MESSAGE.has(a))) return skip;
  for (const [i, a] of args.entries()) {
    if (/^-[a-zA-Z]*m$/.test(a) || a === '--message') skip.add(i + 1);
    else if (/^-m./.test(a) || a.startsWith('--message=')) skip.add(i);
  }
  return skip;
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

/** `-EncodedCommand` / `-EncodedArguments` của powershell: mọi tiền tố, cả dạng `/enc`. */
function isEncodedFlag(x: string): boolean {
  const m = /^[-/](e[a-z]*)$/.exec(x);
  if (!m) return false;
  const f = m[1] ?? '';
  return f === 'ec' || f === 'ea' || 'encodedcommand'.startsWith(f) || 'encodedarguments'.startsWith(f);
}

/** Lệnh lồng / code inline của trình thông dịch; trả `true` nếu đã xử lý (không xét đối số như đường dẫn nữa). */
function handleInterp(name: string, words: string[], w: Walk): boolean {
  const lower = words.map((x) => x.toLowerCase());
  const base = interpBase(name);
  if ((base === 'powershell' || base === 'pwsh') && lower.some(isEncodedFlag)) {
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
    const dialect: Dialect = isPs ? 'powershell' : base === 'cmd' ? 'cmd' : (it?.dialect ?? 'bash');
    walk(code, { ...w, dialect, depth: w.depth + 1 });
    return true;
  }
  w.out.inline.push({ interp: name, code });
  // Đối số còn lại của code inline (`perl -ne '…' file`) vẫn là đường dẫn.
  const skip = 'code' in found ? found.i : found.at;
  for (const [i, a] of words.entries()) if (i !== skip) considerWord(a, w);
  return true;
}

function changeDir(args: string[], w: Walk): void {
  const dest = args.find((a) => !a.startsWith('-')) ?? '~';
  addPath(dest, w);
  const v = expandWith(dest, w.dialect, w.vars, w.local);
  if (v !== null) w.cwd = isAbsolute(v) || w.cwd === '' ? v : `${w.cwd}/${v}`;
}

/** Bỏ các phép gán đầu lệnh (`X=… cmd`, PowerShell `$x = …`); trả các từ còn lại, `null` nếu cả đoạn là phép gán. */
function stripAssignments(words: readonly string[], w: Walk): string[] | null {
  let rest = [...words];
  if (w.dialect === 'powershell' && /^\$(env:)?[A-Za-z_]\w*$/i.test(rest[0] ?? '') && rest[1] === '=') {
    assign({ name: (rest[0] ?? '').replace(/^\$(env:)?/i, '').toUpperCase(), value: rest.slice(2).join(' ') }, w);
    return null;
  }
  for (let a = assignment(rest[0] ?? '', w.dialect); a; a = assignment(rest[0] ?? '', w.dialect)) {
    assign(a, w);
    rest = rest.slice(1);
  }
  return rest;
}

function walkArgs(name: string, args: readonly string[], w: Walk): void {
  if (DECLARE.has(name)) {
    for (const a of args) {
      const asg = assignment(a, 'bash');
      if (asg) assign(asg, w);
    }
    return;
  }
  const skip = name === 'git' ? gitSkip(args) : new Set<number>();
  const search = ALWAYS_RECURSIVE.has(name) || args.some((a) => RECURSE_FLAG.test(a) || a.toLowerCase() === '-recurse');
  for (const [i, a] of args.entries()) {
    if (skip.has(i)) continue;
    if (w.dialect === 'powershell' && a.includes('\u0000') && !PS_PRINT.has(name)) {
      w.out.opaque.push(`biểu thức con làm đối số của ${name}`);
      continue;
    }
    // git `rev:path` (`git show HEAD:src/a.ts`) → phần sau `:`.
    const rev = name === 'git' && !/^[a-z]:/i.test(a) ? /^[^:/\\\s]+:(.+)$/.exec(a)?.[1] : undefined;
    considerWord(rev ?? a, w, { listOnly: LIST_ONLY.has(name), search });
  }
}

function walk(src: string, w: Walk): void {
  if (w.depth > MAX_DEPTH) {
    w.out.opaque.push('lồng quá sâu');
    return;
  }
  const lx = lexShell(src, w.dialect);
  for (const s of lx.substitutions) walk(s, { ...w, depth: w.depth + 1 });
  for (const seg of lx.segments) {
    for (const r of seg.redirects) addPath(r.target, w, r.write ? 'write' : 'read');
    const words = stripAssignments(seg.words, w);
    const [prog, ...args] = words ?? [];
    if (prog === undefined) continue;
    const name = progName(prog);
    if (CD.has(name)) {
      changeDir(args, w);
      continue;
    }
    if (pathLike(prog)) addPath(prog, w);
    if (handleInterp(name, args, w)) continue;
    walkArgs(name, args, w);
  }
}

/** Dò mục tiêu của một lệnh shell. `vars`: biến môi trường biết trước (HOME, USERPROFILE, APPDATA…), khoá chữ hoa. */
export function extractShellTargets(command: string, dialect: Dialect, vars: Readonly<Record<string, string>>): ShellTargets {
  const out: ShellTargets = { paths: [], inline: [], opaque: [] };
  walk(command, { cwd: '', vars, local: new Map(), dialect, out, depth: 0 });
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
