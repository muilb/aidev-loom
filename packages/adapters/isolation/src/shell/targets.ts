/**
 * Dò mục tiêu của một lệnh shell từ kết quả lex (02 §7.3, AC-06-17; mang từ spike S2): đối số trông như đường dẫn,
 * redirect (đọc / ghi), `cd` / `Set-Location` / `pushd` đổi cwd cho lệnh sau, trình thông dịch shell lồng nhau
 * (`bash -c`, `powershell -Command`, `cmd /c`, lex đệ quy) và code inline (`node -e`, `python -c`…).
 */
import { OPAQUE_CMDS, SEARCH_DEFAULT_CWD, findExecs, planArgs, progName, stripControl, unwrap } from './commands.ts';
import { interpUse } from './interp.ts';
import { inlineWritesFiles, perlRubyCodeRisky } from './scripts.ts';
import { REGISTRY_PATH } from './writes.ts';
import { type Dialect, LITERAL_DOLLAR, lexShell, type Segment } from './lex.ts';
import { GIT_CONFIG_ENV, GIT_HOME_ENV, gitRisk, gitSkip, psGitEnv } from './git.ts';
import { calleeRisk, dotCallRisk, psAssign, splitsBeforeName } from './callee.ts';
import { commandRisk, inlineOutbound, wrappedRisk } from './outbound.ts';
import { dotsAfterGlob, linuxRisks, linuxSlashes } from './linux.ts';
import { assignment, expandAll, expandArg, expandBraces, globTargets, hasGlob, hasVarRef, mentionsPsAuto, type LocalVars } from './words.ts';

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

/** `[Environment]::SetEnvironmentVariable(n, v, 'User'|'Machine')` (giống `setx`); 2 đối số = chỉ tiến trình. */
const PS_ENV_PERSIST = /\[(system\.)?environment\]::setenvironmentvariable\s*\([^)]*,[^)]*,/i;
/** PowerShell chạy chuỗi / scriptblock như lệnh ngoài `iex` (review #211 lần 3). */
const PS_EVAL = /\$executioncontext\b|\.invokescript\s*\(|\.expandstring\s*\(|\.newscriptblock\s*\(|\.addscript\s*\(|\.addcommand\s*\(|\[scriptblock\]|\[(system\.)?management\.automation\.|process\]::start|\[activator\]|\.invoke(returnasis)?\s*\(|&\s*\(\s*\[|startinfo\b|diagnostics\.process\b|new-object\b[^;|\n]*\s-c|win32_process/i;
const CD = new Set(['cd', 'set-location', 'sl', 'chdir', 'pushd', 'push-location']);
const SENSITIVE_WORD = /(^|[\\/])(\.env[^\\/]*|id_[a-z0-9]+|[^\\/]+\.(pem|key|pfx|p12)|\.git-credentials|\.npmrc|credentials(\.json)?|auth\.json)$/i;
const DEV_NULL = /^(\/dev\/(null|stdout|stderr)|nul|\$null)$/i;
/** Lệnh chỉ liệt kê / xoá / tạo, không đọc nội dung: glob chỉ xét phần thư mục cố định. */
const LIST_ONLY = new Set(['ls', 'dir', 'gci', 'get-childitem', 'rm', 'rmdir', 'rd', 'del', 'erase', 'remove-item', 'ri', 'mkdir', 'md', 'new-item', 'ni', 'touch', 'du', 'stat', 'test-path']);
/** Lệnh khai biến của bash: đối số `NAME=value` là phép gán. */
const DECLARE = new Set(['export', 'declare', 'local', 'readonly', 'typeset']);
/** Lệnh bash gán biến có tên ở đối số. */
const SETS_VARS = new Set(['read', 'mapfile', 'readarray', 'getopts', 'unset']);
/** Lệnh luôn đọc đệ quy thư mục đối số. */
const ALWAYS_RECURSIVE = new Set(['rg', 'ag', 'ack', 'fd', 'find', 'tar', 'zip', '7z', 'robocopy', 'xcopy', 'rsync', 'compress-archive']);
/**
 * Cờ đệ quy (`-r`, `-rn`, `-R`, `-a` của cp, `--recursive`, `-Recurse`). Chỉ cụm cờ ngắn (`-avz`), không phải tham số
 * PowerShell dài (`-Destination`). Bắt thừa chỉ làm kiểm chặt hơn.
 */
const RECURSE_FLAG = /^(-[a-zA-Z]{0,4}[rRa][a-zA-Z]{0,4}|--recursive|--archive)$/;
/**
 * Lệnh in ra: không đọc file qua đối số. Biến không giải được ở đây thì bỏ qua (`echo $PATH`), đối số khác vẫn xét; ở
 * PowerShell được nhận biểu thức con `(…)` làm đối số (lệnh khác → không phân tích được).
 */
const PRINT = new Set(['echo', 'printf', 'write', 'write-output', 'write-host', 'write-verbose', 'write-error', 'write-warning']);
const URL_RE = /^[a-z][\w+.-]+:\/\//i;
/** `file://host/…` với host khác `localhost`: file trên máy khác (UNC). */
const FILE_URL_HOST = /^(-{1,2}[\w-]+[=:]|-[A-Za-z]+)?@?file:\/\/(?!\/|localhost[\\/])/i;
const MAX_DEPTH = 4;

/**
 * Một từ có phải đường dẫn không (best-effort). Option `--x=path` / `-d@path` → phần sau; `@path` (curl, `-d @file`)
 * → bỏ `@`; `file:///C:/x` → `C:/x`, `file://localhost/x` → `/x`; URL khác không phải đường dẫn (scheme một chữ cái là
 * ổ đĩa: `C://x`). Từ có glob (`*`, `?`, `[…]`) là đường dẫn theo cwd.
 */
export function pathLike(w: string): string | null {
  let v = /^-{1,2}[\w-]+[=:](.+)$/.exec(w)?.[1] ?? /^-[A-Za-z]+(@.+)$/.exec(w)?.[1] ?? w;
  if (v.startsWith('@')) v = v.slice(1);
  if (/^file:\/\//i.test(v)) {
    const f = v.slice(7).replace(/^localhost(?=[\\/])/i, '');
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
  linux: boolean;
  out: ShellTargets;
  depth: number;
}

const shown = (s: string): string => s.replaceAll(LITERAL_DOLLAR, '$').slice(0, 80);
/** Chữ trong nháy được chạy lại như lệnh (`bash -c '…$x…'`, `eval`): `$` lại là biến / substitution. */
const unquoted = (s: string): string => s.replaceAll(LITERAL_DOLLAR, '$');
const opaque = (w: Walk, reason: string): void => void w.out.opaque.push(reason);

/** Mảnh đáng ngại trong một từ "giống code": tuyệt đối, `~`, biến, `..`, đoạn bắt đầu bằng `.` (`.ssh`, `.env`), tên nhạy cảm. */
const RISKY_TOKEN = /^[~\\/]|^[a-z]:|\$|(^|[\\/])\.\.([\\/]|$)|(^|[\\/])\.[A-Za-z]/i;
const risky = (t: string): boolean => RISKY_TOKEN.test(t) || t.includes(LITERAL_DOLLAR) || SENSITIVE_WORD.test(t);

/**
 * Từ có dấu nháy / `;` / backtick, hoặc tương đối có khoảng trắng / ngoặc, thường là code của trình thông dịch chưa nhận
 * ra hoặc chữ thường có `/`. Có mảnh đáng ngại → `opaque`; có `:` / nháy / `;` (không phải tên file Windows) → `skip`;
 * còn lại là đường dẫn tương đối có khoảng trắng (`test/my file.test.ts`).
 */
function codeLike(raw: string): 'path' | 'skip' | 'opaque' {
  if (!/['"`;]/.test(raw) && (isAbsolute(raw) || !/[\s()]/.test(raw))) return 'path';
  if (raw.split(/[\s()'"`;,=]+/).some(risky)) return 'opaque';
  return /['"`;:]/.test(raw) ? 'skip' : 'path';
}

type Access = 'read' | 'write' | 'search';

function addPath(raw: string, w: Walk, access: Access = 'read'): void {
  if (DEV_NULL.test(raw)) return;
  if (raw.includes('\u0000')) return opaque(w, `substitution trong đường dẫn: ${raw.split('\u0000').join('$(…)')}`);
  const kind = codeLike(raw);
  if (kind === 'opaque') return opaque(w, `từ trông như đường dẫn nhưng giống code: ${shown(raw)}`);
  if (kind === 'skip') return;
  const r = expandAll(raw, w.dialect, w.vars, w.local);
  if ('error' in r) return opaque(w, `${r.error} trong ${shown(raw)}`);
  for (const v of r.values) {
    // `C://x` → `C:/x` (Git Bash đọc được dạng hai gạch).
    const p = (w.linux ? linuxSlashes(shown(v), w.dialect) : shown(v)).replace(/^([a-z]:)[\\/]{2,}/i, '$1/');
    w.out.paths.push({ raw: p, cwd: w.cwd, write: access === 'write', ...(access === 'search' ? { search: true as const } : {}) });
  }
}

/**
 * Một đối số: mở biến (biến lạ → opaque, trừ lệnh in ra), brace expansion (bash), rồi xét như đường dẫn. Glob: có thể
 * khớp tên nhạy cảm → opaque (trừ lệnh chỉ liệt kê / xoá), không thì đọc phần thư mục cố định.
 */
/** `bare`: đối số của lệnh tìm kiếm / ghi là đường dẫn dù không có `/` (`rg tok src`, `cd ~ && rm -rf Documents`). */
function considerWord(a: string, w: Walk, o: { listOnly?: boolean; access?: Access; print?: boolean; bare?: boolean } = {}): void {
  if (mentionsPsAuto(a, w.dialect)) return;
  if (FILE_URL_HOST.test(a)) return opaque(w, `file:// tới máy khác: ${shown(a)}`);
  let words = [a];
  if (hasVarRef(a, w.dialect)) {
    const r = expandAll(a, w.dialect, w.vars, w.local);
    if ('error' in r) return o.print ? undefined : opaque(w, `${r.error} trong ${shown(a)}`);
    words = r.values;
  }
  for (const word of words) {
    const alts = w.dialect === 'bash' && word.includes('{') ? expandBraces(word) : [word];
    if (!alts) return opaque(w, `brace expansion quá lớn: ${shown(word)}`);
    for (const x of alts) {
      const p = pathLike(x) ?? (o.bare && !x.startsWith('-') && !URL_RE.test(x) ? x : null);
      if (!p) continue;
      // `\\?\C:\…`, `\\.\C:\…`: `?` / `.` là tiền tố thiết bị, không phải glob.
      if (!hasGlob(p.replace(/^[\\/]{2}[?.][\\/]/, ''))) {
        addPath(p, w, o.access);
        continue;
      }
      const g = globTargets(p, w.dialect);
      if (w.linux && dotsAfterGlob(p, g.base)) opaque(w, `không xác định được đường dẫn: ${shown(p)}`);
      else if (g.sensitive && !o.listOnly) opaque(w, `glob có thể khớp mục nhạy cảm (${g.sensitive}): ${shown(p)}`);
      else addPath(g.base, w, o.access);
    }
  }
}

/** Gán biến: giá trị cũng là một đối số (xét như đường dẫn); giữ giá trị đã mở cho `$NAME` về sau (không tĩnh → `null`). */
function assign(a: { name: string; value: string }, w: Walk): void {
  // `CDPATH=~ cd .ssh` đổi nghĩa của `cd` tương đối (cả shell con thừa hưởng biến môi trường).
  if (a.name.toUpperCase() === 'CDPATH') return opaque(w, 'CDPATH đổi nghĩa của cd');
  // `CURL_HOME=. curl …` / `WGETRC=cfg wget …`: cấu hình (đích ghi, URL) trong file agent tự viết.
  if (/^(CURL_HOME|WGETRC)$/i.test(a.name)) return opaque(w, `${a.name} chọn file cấu hình không kiểm được`);
  if (GIT_CONFIG_ENV.test(a.name)) return opaque(w, `${a.name} đổi cấu hình git (alias, include) hay thư mục git ghi file ra`);
  const r = a.value.includes('\u0000') ? null : expandAll(a.value, w.dialect, w.vars, w.local);
  if (!r || 'error' in r) {
    w.local.set(a.name, null);
    return;
  }
  considerWord(a.value, w);
  w.local.set(a.name, r.values.length === 1 ? (r.values[0] ?? null) : r.values);
}

/** Lệnh lồng / code inline của trình thông dịch; trả `true` nếu đã xử lý (không xét đối số như đường dẫn nữa). */
function handleInterp(name: string, words: string[], w: Walk, stdin: boolean): boolean {
  const u = interpUse(name, words, stdin);
  if (u.kind === 'none') return false;
  if (u.kind === 'opaque') opaque(w, u.reason);
  else if (u.kind === 'code' && (inlineWritesFiles(u.code) || inlineOutbound(u.code) || perlRubyCodeRisky(name, u.code))) opaque(w, `code inline của ${name} ghi file / chạy lệnh`);
  else if (u.kind === 'shell') walk(unquoted(u.code), { ...w, dialect: u.dialect, depth: w.depth + 1 });
  else {
    w.out.inline.push({ interp: name, code: u.code });
    // Đối số còn lại của code inline (`perl -ne '…' file`) vẫn là đường dẫn; `perl -pi` / `ruby -i` sửa tại chỗ → ghi.
    const inPlace = /^(perl|ruby)/.test(name) && words.some((x, i) => i !== u.skip && /^-[acnpstTuUvwWXSl0-9]*i/.test(x));
    for (const [i, a] of words.entries()) {
      if (i !== u.skip) considerWord(a, w, inPlace && !a.startsWith('-') ? { access: 'write', bare: true } : {});
    }
  }
  return true;
}

function changeDir(args: string[], w: Walk): void {
  const dest = args.find((a) => !a.startsWith('-')) ?? '~';
  if (REGISTRY_PATH.test(dest)) return opaque(w, `cd vào registry: ${shown(dest)}`);
  addPath(dest, w);
  const r = expandAll(dest, w.dialect, w.vars, w.local);
  if ('error' in r || codeLike(dest) !== 'path') return; // addPath đã báo / không phải đường dẫn
  const v = r.values[0];
  if (r.values.length !== 1 || v === undefined) return opaque(w, `cd tới nhiều thư mục: ${shown(dest)}`);
  w.cwd = isAbsolute(v) || w.cwd === '' ? v : `${w.cwd}/${v}`;
}

/**
 * Bỏ các phép gán đầu lệnh (`X=… cmd`); trả các từ còn lại, `null` nếu cả đoạn là phép gán. PowerShell `$x = …`: một
 * giá trị → gán; nhiều từ → biến không tĩnh, phần sau `=` là lệnh (`$x = Get-Content f`).
 */
function stripAssignments(words: readonly string[], w: Walk): string[] | null {
  let rest = [...words];
  if (w.dialect === 'powershell' && /^\$(env:)?[A-Za-z_]\w*$/i.test(rest[0] ?? '') && rest[1] === '=') {
    const name = (rest[0] ?? '').replace(/^\$(env:)?/i, '').toUpperCase();
    if (rest.length === 3) {
      assign({ name, value: rest[2] ?? '' }, w);
      return null;
    }
    w.local.set(name, null);
    return stripAssignments(rest.slice(2), w);
  }
  const ps = w.dialect === 'powershell' && (rest.length > 1 || !assignment(rest[0] ?? '', 'powershell')) ? psAssign(rest) : null;
  if (ps) {
    for (const n of ps.names) w.local.set(n, null);
    if (ps.rest.length > 1) return stripAssignments(ps.rest, w);
    for (const a of ps.rest) if (!a.includes('\u0000')) considerWord(a, w, { print: true });
    return null;
  }
  // `x+=…`: nối vào giá trị cũ.
  const plus = w.dialect === 'bash' ? /^([A-Za-z_]\w*)\+=/.exec(rest[0] ?? '') : null;
  if (plus) {
    w.local.set((plus[1] ?? '').toUpperCase(), null);
    return stripAssignments(rest.slice(1), w);
  }
  for (let a = assignment(rest[0] ?? '', w.dialect); a; a = assignment(rest[0] ?? '', w.dialect)) {
    assign(a, w);
    rest = rest.slice(1);
  }
  return rest;
}

/**
 * Vòng lặp: bash `for NAME in LIST` → NAME nhận từng giá trị của LIST (đã mở biến; glob giữ nguyên để xét lúc dùng);
 * `for NAME` / LIST không tĩnh → không tĩnh. PowerShell `foreach ($x in …)` (trong biểu thức con) → `$x` không tĩnh.
 */
function forLoop(words: readonly string[], w: Walk): boolean {
  const [a, b, c] = words;
  if (w.dialect === 'powershell' && /^\$[A-Za-z_]\w*$/.test(a ?? '') && b?.toLowerCase() === 'in') {
    w.local.set((a ?? '').slice(1).toUpperCase(), null);
    for (const x of words.slice(2)) if (!x.includes('\u0000')) considerWord(x, w);
    return true;
  }
  if (w.dialect !== 'bash' || a !== 'for' || !/^[A-Za-z_]\w*$/.test(b ?? '')) return false;
  w.local.set((b ?? '').toUpperCase(), c === 'in' ? loopValues(words.slice(3), w) : null);
  return true;
}

function loopValues(items: readonly string[], w: Walk): string[] | null {
  const out: string[] = [];
  for (const x of items) {
    const r = x.includes('\u0000') ? null : expandAll(x, w.dialect, w.vars, w.local);
    if (!r || 'error' in r) return null;
    for (const v of r.values) {
      const alts = expandBraces(v);
      if (!alts) return null;
      out.push(...alts);
    }
    if (out.length > 64) return null;
  }
  return out.length > 0 ? out : null;
}

/** Tên lệnh, `null` nếu cả đoạn là biểu thức PowerShell (`$x…` đầu câu: in ra) hay không biết lệnh nào chạy. */
function progWord(prog: string, args: readonly string[], w: Walk, called: boolean): string | null {
  const why = calleeRisk(prog, args, w.dialect, called);
  if (why) return (opaque(w, why), null);
  if (w.dialect === 'powershell' && prog.startsWith('$') && !called) {
    for (const a of [prog, ...args]) if (!a.includes('\u0000')) considerWord(a, w, { print: true });
    return null;
  }
  if (!hasVarRef(prog, w.dialect)) return prog;
  // Thư mục nằm trong biến: một giá trị, không bị bash tách từ (biến môi trường của máy thì tin).
  const r = expandAll(prog, w.dialect, w.vars, w.local);
  const env = expandAll(prog, w.dialect, w.vars, new Map());
  if ('values' in r && r.values.length === 1 && ('values' in env || !/\s/.test(r.values[0] ?? ''))) return r.values[0] ?? null;
  return (opaque(w, `tên lệnh là biến không tĩnh: ${shown(prog)}`), null);
}

function walkArgs(name: string, args: readonly string[], w: Walk, gitWhy: string | null): void {
  if (DECLARE.has(name) || (name === 'set' && w.dialect === 'cmd')) {
    for (const a of args) {
      const asg = assignment(a, 'bash');
      if (asg) assign(asg, w);
    }
    return;
  }
  // `printf -v x …`, `read x`…: gán biến theo cách không theo được.
  if (SETS_VARS.has(name) || (name === 'printf' && args[0]?.startsWith('-v'))) {
    for (const a of args) if (/^[A-Za-z_]\w*$/.test(a)) w.local.set(a.toUpperCase(), null);
    return;
  }
  if (gitWhy) return opaque(w, gitWhy);
  const plan = planArgs(name, args);
  if (plan.opaque) return opaque(w, plan.opaque);
  const skip = name === 'git' ? gitSkip(args) : new Set<number>();
  const search = ALWAYS_RECURSIVE.has(name) || args.some((a) => RECURSE_FLAG.test(a) || a.toLowerCase() === '-recurse');
  const print = PRINT.has(name);
  for (const [i, a] of args.entries()) {
    if (skip.has(i) || plan.skip.has(i)) continue;
    if (w.dialect === 'powershell' && a.includes('\u0000') && !print) {
      opaque(w, `biểu thức con làm đối số của ${name}`);
      continue;
    }
    const access: Access = plan.write.has(i) ? 'write' : plan.read.has(i) || !search ? 'read' : 'search';
    // git `rev:path` (`git show HEAD:src/a.ts`, `:.env`, `:0:.env`) → phần sau `:`; URL (`https://…`) thì không.
    const rev = name === 'git' && !URL_RE.test(a) && !/^[a-z]:/i.test(a) ? /^[^:/\\\s]*(?::\d)?:(.+)$/.exec(a)?.[1] : undefined;
    const word = plan.rewrite?.get(i) ?? rev ?? (name === 'dd' ? a.replace(/^(if|of)=/, '') : name === '7z' ? a.replace(/^-o(?=.)/, '') : a);
    considerWord(word, w, { listOnly: LIST_ONLY.has(name), access, print, bare: access !== 'read' });
  }
  if (plan.extractTo) addPath('.', w, 'write');
  for (const p of plan.extraWrites ?? []) addPath(p, w, 'write');
  if (name === 'find') for (const { cmd, root } of findExecs(args)) findExec(cmd, root, w);
  // Tìm đệ quy không ghi thư mục → thư mục hiện tại (như Grep của lõi khi thiếu `path`).
  if (search && SEARCH_DEFAULT_CWD.has(name) && !plan.hasPath) addPath('.', w, 'search');
}

/** Lệnh của `find -exec` (`{}` đã thay bằng gốc): đọc chính gốc bỏ đi (đã tìm), ghi gốc giữ (`-exec rm {} +`). */
function findExec(cmd: string[], root: string | null, w: Walk): void {
  const out: ShellTargets = { paths: [], inline: [], opaque: [] };
  walkSegment({ words: cmd, redirects: [] }, cmd, { ...w, out, depth: w.depth + 1 });
  const searched = new Set(w.out.paths.filter((t) => t.search && t.cwd === w.cwd).map((t) => t.raw));
  w.out.paths.push(...out.paths.filter((t) => t.write || t.search || (t.raw !== root && !searched.has(t.raw))));
  w.out.inline.push(...out.inline);
  w.out.opaque.push(...out.opaque);
}

function walkSegment(seg: Segment, words: string[], w: Walk): void {
  for (const r of seg.redirects) addPath(r.target, w, r.write ? 'write' : 'read');
  if (forLoop(words, w)) return;
  const own = stripAssignments(words, w) ?? [];
  const un = unwrap(own);
  if ('opaque' in un) return opaque(w, un.opaque);
  for (const a of un.assigns) {
    const asg = assignment(a, 'bash');
    if (asg) assign(asg, w);
  }
  const [first, ...rest] = un.words;
  const expand = (a: string) => expandArg(a, w.dialect, w.vars, w.local);
  if (w.dialect === 'bash' && splitsBeforeName(own.slice(0, own.length - un.words.length), expand)) return opaque(w, 'biến không tĩnh trước tên lệnh');
  const dotRisk = w.dialect === 'powershell' ? dotCallRisk(words) : null;
  if (dotRisk) return opaque(w, dotRisk);
  const prog = first === undefined ? null : progWord(first, rest, w, (!!seg.called && first === seg.words[0]) || un.words.length < own.length);
  if (prog === null) return;
  // `git-update-ref …` (trong `git --exec-path`, có bản cài đặt lên PATH) chạy như `git update-ref …` (review #264).
  const dashed = /^git-([a-z0-9][a-z0-9-]*)$/.exec(progName(prog));
  const name = dashed ? 'git' : progName(prog);
  const args = dashed ? [dashed[1] ?? '', ...rest] : rest;
  const git = (a: readonly string[], program: boolean): string | null =>
    !program && GIT_HOME_ENV.some((k) => w.local.has(k)) ? 'đổi thư mục home trước khi gọi git (cấu hình git khác)' : gitRisk(a, expand, { program, arrays: w.dialect === 'powershell' });
  const why = OPAQUE_CMDS[name] ?? commandRisk(name, args) ?? wrappedRisk([prog, ...args], w.dialect, expand, git);
  if (why) return opaque(w, why);
  if (CD.has(name)) return changeDir(args, w);
  // `eval`: nối đối số thành lệnh rồi xét như lệnh lồng.
  if (name === 'eval') return walk(unquoted(args.join(' ')), { ...w, depth: w.depth + 1 });
  // cmd `for /f … in (file)` đọc nội dung file, `for %x in (…)` lặp: không mở tĩnh.
  if (w.dialect === 'cmd' && name === 'for') return opaque(w, 'cmd for');
  if (pathLike(prog)) addPath(prog, w);
  if (handleInterp(name, args, w, !!seg.pipedIn || seg.redirects.some((r) => !r.write))) return;
  walkArgs(name, args, w, name === 'git' ? git(args, dashed !== null) : null);
}

function walk(src: string, w: Walk): void {
  if (w.depth > MAX_DEPTH) return opaque(w, 'lồng quá sâu');
  if (w.dialect === 'powershell' && PS_EVAL.test(src)) return opaque(w, 'PowerShell chạy chuỗi / scriptblock như lệnh');
  if (w.dialect === 'powershell' && PS_ENV_PERSIST.test(src)) return opaque(w, 'SetEnvironmentVariable ghi biến môi trường của người dùng / máy');
  if (w.dialect === 'powershell' && psGitEnv(src)) return opaque(w, 'đặt biến môi trường đổi cấu hình git, thư mục home hay thư mục git ghi file ra');
  const lx = lexShell(src, w.dialect);
  for (const r of lx.unclosed ? [...lx.risks, 'chuỗi hay ngoặc chưa đóng'] : lx.risks) opaque(w, r);
  for (const s of lx.substitutions) walk(s, { ...w, depth: w.depth + 1 });
  // bash `( … )`: cwd đổi trong subshell không ra ngoài.
  const saved: string[] = [];
  for (const seg of lx.segments) {
    const st = stripControl(seg.words, w.dialect);
    if (st.opens) saved.push(w.cwd);
    walkSegment(seg, st.words, w);
    if (st.closes) w.cwd = saved.pop() ?? w.cwd;
  }
}

/** Dò mục tiêu của một lệnh shell. `vars`: biến môi trường biết trước (HOME, USERPROFILE, APPDATA…), khoá chữ hoa. */
export function extractShellTargets(command: string, dialect: Dialect, vars: Readonly<Record<string, string>>, linux = false): ShellTargets {
  const out: ShellTargets = { paths: [], inline: [], opaque: linux ? linuxRisks(command, vars) : [] };
  walk(command, { cwd: '', vars, local: new Map(), dialect, linux, out, depth: 0 });
  return out;
}
