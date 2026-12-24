/**
 * Bảng lệnh và cách phân loại đối số theo lệnh (T-06-25, review #211): từ điều khiển đầu đoạn (`{`, `if`, `!`…), lệnh
 * bọc (`env`, `nohup`, `timeout`…), đối số là đích ghi (`rm`, `cp` đích, `Set-Content`, `sed -i`…), mẫu / script không
 * phải đường dẫn (`grep PATTERN`, `sed SCRIPT`, `awk PROG`), toán hạng file của `test`. Best-effort (02 §7.3): đoán sai
 * thì nghiêng về kiểm chặt hơn (coi là đường dẫn / thêm thư mục hiện tại vào tìm kiếm).
 */
import type { Dialect } from './lex.ts';
import type { ArgPlan } from './plan.ts';
import { awkRisk, sedRisk } from './scripts.ts';
import { extraPlan, gitWrites } from './writes.ts';

export type { ArgPlan } from './plan.ts';

export function progName(w: string): string {
  const b = w.replace(/\\/g, '/').split('/').pop() ?? w;
  return b.toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, '');
}

const BASH_CONTROL = new Set(['{', '}', '!', 'time', 'if', 'then', 'else', 'elif', 'fi', 'do', 'done', 'while', 'until']);
/** PowerShell: từ khoá có điều kiện `(…)` ngay sau (điều kiện đã được xét như biểu thức con). */
const PS_COND = new Set(['if', 'elseif', 'while', 'foreach', 'switch', 'until', 'for']);
const PS_BARE = new Set(['else', 'try', 'catch', 'finally', 'do']);

export interface Stripped {
  words: string[];
  /** bash: đoạn mở subshell `( …`: cwd đổi trong ngoặc không ra ngoài. */
  opens: boolean;
  /** bash: đoạn kết thúc bằng `)` đóng subshell. */
  closes: boolean;
}

function stripPs(ws: string[]): string[] {
  for (;;) {
    const f = (ws[0] ?? '').toLowerCase();
    if (PS_COND.has(f)) ws = ws.slice(ws[1]?.includes('\u0000') ? 2 : 1);
    else if (PS_BARE.has(f) || f === '}') ws = ws.slice(1);
    else if (f.startsWith('{')) ws = f === '{' ? ws.slice(1) : [(ws[0] ?? '').slice(1), ...ws.slice(1)];
    else break;
  }
  const last = ws.at(-1);
  if (last === '}') return ws.slice(0, -1);
  if (last?.endsWith('}') && !last.includes('{')) return [...ws.slice(0, -1), last.slice(0, -1)];
  return ws;
}

/** Bỏ từ điều khiển đầu đoạn (`{ cd ~; …; }`, `if …; then cd ~; fi`, `! cmd`, `time cmd`, PowerShell `if (…) { … }`). */
export function stripControl(words: readonly string[], dialect: Dialect): Stripped {
  let ws = [...words];
  if (dialect === 'powershell') return { words: stripPs(ws), opens: false, closes: false };
  if (dialect !== 'bash') return { words: ws, opens: false, closes: false };
  let opens = false;
  for (let f = ws[0]; f !== undefined; f = ws[0]) {
    if (BASH_CONTROL.has(f)) ws = ws.slice(1);
    else if (f.startsWith('(') && !f.startsWith('((')) {
      opens = true;
      ws = f === '(' ? ws.slice(1) : [f.slice(1), ...ws.slice(1)];
    } else break;
  }
  let closes = false;
  const last = ws.at(-1);
  if (last !== undefined && last.endsWith(')') && !last.endsWith('))') && !last.includes('(')) {
    closes = true;
    ws = last === ')' ? ws.slice(0, -1) : [...ws.slice(0, -1), last.slice(0, -1)];
  }
  return { words: ws, opens, closes };
}

/** Lệnh bọc: chạy lệnh phía sau. `values` = cờ ngắn nhận giá trị; `skip` = số đối số vị trí bỏ (thời lượng của `timeout`). */
const WRAPPERS: Record<string, { values: string; skip?: number }> = {
  env: { values: 'uC' },
  nohup: { values: '' },
  exec: { values: 'a' },
  command: { values: '' },
  builtin: { values: '' },
  nice: { values: 'n' },
  timeout: { values: 'sk', skip: 1 },
  stdbuf: { values: 'ioe' },
  sudo: { values: 'ugCDhprTU' },
};

/**
 * Lệnh chạy tiến trình mà đối số không kiểm được (lệnh lấy từ stdin, máy Linux khác, tiến trình tách rời, tên khác
 * của lệnh).
 */
export const OPAQUE_CMDS: Record<string, string> = {
  xargs: 'xargs lấy đối số từ stdin',
  parallel: 'parallel lấy đối số từ stdin',
  wsl: 'wsl chạy lệnh trong máy Linux (đường dẫn khác Git Bash)',
  'start-process': 'Start-Process chạy tiến trình mới',
  saps: 'Start-Process chạy tiến trình mới',
  start: 'start chạy tiến trình mới',
  iex: 'Invoke-Expression chạy chuỗi như lệnh',
  'invoke-expression': 'Invoke-Expression chạy chuỗi như lệnh',
  icm: 'Invoke-Command chạy scriptblock',
  'invoke-command': 'Invoke-Command chạy scriptblock',
  'start-job': 'Start-Job chạy scriptblock',
  sajb: 'Start-Job chạy scriptblock',
  'start-threadjob': 'Start-ThreadJob chạy scriptblock',
  'add-type': 'Add-Type biên dịch code',
  alias: 'alias đặt tên khác cho lệnh',
  'set-alias': 'Set-Alias đặt tên khác cho lệnh',
  sal: 'Set-Alias đặt tên khác cho lệnh',
  'new-alias': 'New-Alias đặt tên khác cho lệnh',
  nal: 'New-Alias đặt tên khác cho lệnh',
  'import-alias': 'Import-Alias đặt tên khác cho lệnh',
  ipal: 'Import-Alias đặt tên khác cho lệnh',
  doskey: 'doskey đặt tên khác cho lệnh',
};

/**
 * Bỏ lệnh bọc ở đầu (`env X=1 cmd`, `nohup cmd`, `timeout 5 cmd`, `sudo -u x cmd`). `assigns` = `NAME=value` của `env`.
 * `env -S` (tách chuỗi thành lệnh) → không phân tích được.
 */
export function unwrap(words: readonly string[]): { words: string[]; assigns: string[] } | { opaque: string } {
  let ws = [...words];
  const assigns: string[] = [];
  for (let spec = WRAPPERS[progName(ws[0] ?? '')]; spec; spec = WRAPPERS[progName(ws[0] ?? '')]) {
    let i = 1;
    for (; i < ws.length; i++) {
      const a = ws[i] ?? '';
      if (a === '--') {
        i++;
        break;
      }
      if (/^(-[a-zA-Z]*S|--split-string)/.test(a) && progName(ws[0] ?? '') === 'env') return { opaque: 'env -S tách chuỗi thành lệnh' };
      if (a.startsWith('-')) {
        if (/^-[a-zA-Z]+$/.test(a) && spec.values.includes(a.at(-1) ?? '')) i++;
      } else if (progName(ws[0] ?? '') === 'env' && /^[A-Za-z_]\w*=/.test(a)) assigns.push(a);
      else break;
    }
    ws = ws.slice(i + (spec.skip ?? 0));
  }
  return { words: ws, assigns };
}

/** Lệnh mà mọi đối số là đích ghi (xoá / tạo / chuyển / ghi đè). */
const WRITE_ALL = new Set([
  'rm', 'rmdir', 'rd', 'del', 'erase', 'remove-item', 'ri', 'mkdir', 'md', 'touch', 'new-item', 'ni', 'tee', 'tee-object',
  'mv', 'move', 'move-item', 'mi', 'rename-item', 'ren', 'rni', 'clear-content', 'clc', 'unlink', 'shred', 'truncate',
]);
/** Tham số PowerShell mang nội dung (không phải đường dẫn) của lệnh ghi. */
const PS_CONTENT = new Set(['-value', '-itemtype', '-type', '-encoding', '-inputobject', '-filter', '-include', '-exclude']);
/** Ghi nội dung vào file: đường dẫn là đối số vị trí đầu / `-Path`, phần còn lại là nội dung. */
const CONTENT_WRITERS = new Set(['set-content', 'sc', 'add-content', 'ac', 'out-file']);
const PS_PATH = new Set(['-path', '-literalpath', '-lp', '-pspath', '-filepath']);
/** Sao chép: đích là đối số vị trí cuối (`robocopy`, `xcopy`: thứ hai), `-t DIR`, `--target-directory`, `-Destination`. */
const COPY_LIKE = new Set(['cp', 'copy', 'copy-item', 'cpi', 'ln', 'rsync', 'scp', 'install']);
const COPY_SECOND = new Set(['robocopy', 'xcopy']);


const positional = (args: readonly string[]): number[] => [...args.keys()].filter((i) => !(args[i] ?? '').startsWith('-'));

function contentWriter(args: readonly string[], plan: ArgPlan): void {
  let pathSeen = false;
  for (let i = 0; i < args.length; i++) {
    const a = (args[i] ?? '').toLowerCase();
    if (PS_PATH.has(a)) {
      plan.write.add(++i);
      pathSeen = true;
    } else if (a.startsWith('-')) {
      if (PS_CONTENT.has(a)) plan.skip.add(++i);
    } else if (!pathSeen) {
      plan.write.add(i);
      pathSeen = true;
    } else plan.skip.add(i);
  }
}

function copyLike(name: string, args: readonly string[], plan: ArgPlan): void {
  const pos: number[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    const lower = a.toLowerCase();
    if (lower === '-t' || lower === '--target-directory' || (lower.length >= 3 && '-destination'.startsWith(lower))) plan.write.add(++i);
    else if (lower.startsWith('--target-directory=')) plan.write.add(i);
    else if (!a.startsWith('-')) pos.push(i);
  }
  const dest = COPY_SECOND.has(name) ? pos[1] : pos.length > 1 ? pos.at(-1) : undefined;
  if (dest !== undefined && plan.write.size === 0) plan.write.add(dest);
}

/**
 * Lưu trữ: `tar czf X …` / `tar -cf X` / `--file=X` (tạo → X ghi; giải nén → X đọc, `-C D` / cwd ghi); `zip X …` (X ghi);
 * `7z a X …` (X ghi), `7z x X -oD` (D / cwd ghi). Cụm cờ của tar (`czf`) không phải đường dẫn.
 */
function archivePlan(name: string, args: readonly string[], plan: ArgPlan): void {
  if (name === 'tar') return tarPlan(args, plan);
  const pos = positional(args);
  if (name === 'zip') return void (pos[0] !== undefined && plan.write.add(pos[0]));
  const [cmd, archive] = pos;
  if (cmd === undefined) return;
  plan.skip.add(cmd);
  const mode = (args[cmd] ?? '').toLowerCase();
  if (archive !== undefined && (mode === 'a' || mode === 'u')) plan.write.add(archive);
  const out = args.findIndex((a) => a.startsWith('-o'));
  if (out >= 0) plan.write.add(out);
  else if (mode === 'x' || mode === 'e') plan.extractTo = true;
}

function tarPlan(args: readonly string[], plan: ArgPlan): void {
  let create = false;
  let extract = false;
  let file: number | undefined;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    if (a === '-C' || a === '--directory') {
      plan.write.add(++i);
      continue;
    }
    const cluster = i === 0 && /^[A-Za-z]+$/.test(a) ? a : /^-[A-Za-z]+$/.test(a) ? a.slice(1) : null;
    if (cluster !== null) {
      if (i === 0 && !a.startsWith('-')) plan.skip.add(i);
      create ||= /[cruA]/.test(cluster);
      extract ||= cluster.includes('x');
      if (cluster.endsWith('f')) file = ++i;
    } else if (a === '--file') file = ++i;
    else if (a.startsWith('--file=') || a.startsWith('--directory=')) {
      if (a.startsWith('--file=')) file = i;
      else plan.write.add(i);
    } else if (a === '--create' || a === '--append' || a === '--update') create = true;
    else if (a === '--extract' || a === '--get') extract = true;
  }
  if (file !== undefined && create) plan.write.add(file);
  else if (file !== undefined) plan.read.add(file);
  if (extract && plan.write.size === 0) plan.extractTo = true;
}

function gitPlan(args: readonly string[], plan: ArgPlan): void {
  for (const [i, a] of args.entries()) if (a === '-C') plan.write.add(i + 1);
  const sub = args.findIndex((a, i) => !a.startsWith('-') && args[i - 1] !== '-C' && args[i - 1] !== '-c');
  const rest = positional(args).filter((i) => i > sub);
  if (args[sub] === 'init' && rest[0] !== undefined) plan.write.add(rest[0]);
  if (args[sub] === 'clone' && rest.length >= 2) plan.write.add(rest.at(-1) ?? -1);
  gitWrites(args, sub, plan);
}

/**
 * Lệnh có mẫu / script ở đối số vị trí đầu (trừ khi có `-e` / `-f`): `values` = cờ ngắn nhận giá trị; `pat` / `file` =
 * cờ cho mẫu / file mẫu; `long` = cờ dài chắc chắn nhận giá trị ở từ kế.
 */
interface PatternSpec {
  values: string;
  pat: string;
  file: string;
  long?: readonly string[];
}
const GREP: PatternSpec = {
  values: 'efmABCdD', pat: 'e', file: 'f',
  long: ['--regexp', '--file', '--max-count', '--after-context', '--before-context', '--context', '--include', '--exclude', '--exclude-dir'],
};
const PATTERN_CMDS: Record<string, PatternSpec> = {
  grep: GREP, egrep: GREP, fgrep: GREP,
  rg: {
    values: 'efgtTmABCjMEr', pat: 'e', file: 'f',
    long: ['--regexp', '--file', '--glob', '--iglob', '--type', '--type-not', '--max-count', '--after-context', '--before-context', '--context', '--max-depth', '--replace'],
  },
  ag: { values: 'GgmABC', pat: '', file: '' },
  ack: { values: 'gmABC', pat: '', file: '' },
  fd: { values: 'tedEcj', pat: '', file: '' },
  sed: { values: 'el', pat: 'e', file: 'f' },
  awk: { values: 'Fvf', pat: '', file: 'f' }, gawk: { values: 'Fvf', pat: '', file: 'f' },
  mawk: { values: 'Fvf', pat: '', file: 'f' }, nawk: { values: 'Fvf', pat: '', file: 'f' },
};

/** Cờ chạy chương trình tuỳ ý trên file tìm thấy: `rg --pre`, `fd -x` / `-X` / `--exec`. */
const EXEC_FLAG: Record<string, RegExp> = { rg: /^--pre(=|$)/, fd: /^(-[a-zA-Z]*[xX]$|--exec(-batch)?(=|$))/ };

function patternPlan(name: string, spec: PatternSpec, args: readonly string[], plan: ArgPlan): void {
  let explicit = false;
  const pos: number[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    if (a === '--') {
      pos.push(...[...args.keys()].filter((k) => k > i));
      break;
    }
    if (EXEC_FLAG[name]?.test(a)) plan.opaque = `${name} ${a} chạy chương trình trên file tìm thấy`;
    if (a.startsWith('--')) {
      const key = a.split('=')[0] ?? a;
      if (key === '--regexp' || key === '--file' || key === '--expression') explicit = true;
      if (!a.includes('=') && spec.long?.includes(a)) {
        (a === '--file' ? plan.read : plan.skip).add(++i);
      } else if (key === '--regexp' || key === '--expression') plan.skip.add(i);
      continue;
    }
    if (!/^-[A-Za-z]/.test(a)) {
      pos.push(i);
      continue;
    }
    const letters = a.slice(1);
    const k = [...letters].findIndex((c) => spec.values.includes(c));
    if (k < 0) continue;
    const flag = letters[k] ?? '';
    if (flag === spec.pat || flag === spec.file) explicit = true;
    if (k < letters.length - 1) plan.skip.add(i); // giá trị dính: `-A3`, `-e'x'`
    else (flag === spec.file ? plan.read : plan.skip).add(++i);
  }
  if (!explicit && pos[0] !== undefined) plan.skip.add(pos.shift() ?? -1);
  plan.hasPath = pos.length > 0;
  if (name === 'sed' && args.some((a) => /^(-[nrsEzu]*i|--in-place)/.test(a))) for (const i of pos) plan.write.add(i);
}

/**
 * `find`: đối số trước biểu thức là thư mục gốc; biểu thức (`-name x`, `-exec …`) không phải đường dẫn, trừ file mà
 * `-fprint` / `-fprint0` / `-fls` / `-fprintf` ghi (review #211 lần 5). `-delete` xoá dưới thư mục gốc → gốc là đích ghi.
 */
function findPlan(args: readonly string[], plan: ArgPlan): void {
  const first = args.findIndex((a) => /^[-(!]/.test(a));
  plan.hasPath = first !== 0 && args.length > 0;
  if (first >= 0) for (let i = first; i < args.length; i++) plan.skip.add(i);
  for (const [i, a] of args.entries()) {
    if (i < first || !/^-(fprint0?|fls|fprintf)$/.test(a)) continue;
    plan.skip.delete(i + 1);
    plan.write.add(i + 1);
  }
  if (!args.includes('-delete')) return;
  for (const i of findRoots(args).keys()) plan.write.add(i);
  if (!plan.hasPath) (plan.extraWrites ??= []).push('.');
}

/** Thư mục gốc của `find` (chỉ số → từ), rỗng nếu không có (tìm ở thư mục hiện tại). */
function findRoots(args: readonly string[]): Map<number, string> {
  const first = args.findIndex((a) => /^[-(!]/.test(a));
  return new Map([...args.entries()].slice(0, first < 0 ? args.length : first));
}

const FIND_EXEC = new Set(['-exec', '-execdir', '-ok', '-okdir']);

/**
 * Lệnh trong `find … -exec cmd {} ;` / `+`, để xét như lệnh lồng. `{}` là mục dưới thư mục gốc → thay bằng gốc (mỗi gốc
 * một lệnh), để `find ~ -exec rm {} +` thấy đích ghi `~`; `root` để bên gọi bỏ lượt đọc trùng với lượt tìm.
 */
export function findExecs(args: readonly string[]): { cmd: string[]; root: string | null }[] {
  const out: { cmd: string[]; root: string | null }[] = [];
  const roots = [...findRoots(args).values()];
  for (let i = 0; i < args.length; i++) {
    if (!FIND_EXEC.has(args[i] ?? '')) continue;
    const cmd: string[] = [];
    for (i++; i < args.length && args[i] !== ';' && args[i] !== '+'; i++) cmd.push(args[i] ?? '');
    if (!cmd.some((x) => x.includes('{}'))) out.push({ cmd, root: null });
    else for (const r of roots.length > 0 ? roots : ['.']) out.push({ cmd: cmd.map((x) => x.replaceAll('{}', r)), root: r });
  }
  return out;
}

const TEST_UNARY = /^-[bcdefgGhkLNOprsSuwx]$/;
const TEST_BINARY = new Set(['-nt', '-ot', '-ef']);

/** `test` / `[` / `[[`: chỉ toán hạng của phép thử file là đường dẫn (`-n "$CI"` thì không). */
function testPlan(args: readonly string[], plan: ArgPlan): void {
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    const fileOperand = TEST_UNARY.test(args[i - 1] ?? '') || TEST_BINARY.has(args[i - 1] ?? '') || TEST_BINARY.has(args[i + 1] ?? '');
    if (!fileOperand || a === ']' || a === ']]') plan.skip.add(i);
  }
}

/** `dd if=FILE of=FILE`. */
function ddPlan(args: readonly string[], plan: ArgPlan): void {
  for (const [i, a] of args.entries()) if (a.startsWith('of=')) plan.write.add(i);
}

/** Phân loại đối số của một lệnh. */
export function planArgs(name: string, args: readonly string[]): ArgPlan {
  const plan: ArgPlan = { write: new Set(), skip: new Set(), read: new Set(), hasPath: true };
  const spec = PATTERN_CMDS[name];
  if (spec) {
    patternPlan(name, spec, args, plan);
    const risk = name === 'sed' ? sedRisk(args) : /^[gmn]?awk$/.test(name) ? awkRisk(args) : null;
    if (risk) plan.opaque = risk;
  }
  else if (name === 'find') findPlan(args, plan);
  else if (name === 'test' || name === '[' || name === '[[') testPlan(args, plan);
  else if (CONTENT_WRITERS.has(name)) contentWriter(args, plan);
  else if (COPY_LIKE.has(name) || COPY_SECOND.has(name)) copyLike(name, args, plan);
  else if (name === 'git') gitPlan(args, plan);
  else if (name === 'dd') ddPlan(args, plan);
  else if (name === 'tar' || name === 'zip' || name === '7z') archivePlan(name, args, plan);
  else if (WRITE_ALL.has(name)) {
    for (let i = 0; i < args.length; i++) {
      if (PS_CONTENT.has((args[i] ?? '').toLowerCase())) plan.skip.add(++i);
      else plan.write.add(i);
    }
  }
  if (!plan.opaque) extraPlan(name, args, plan);
  return plan;
}

/** Lệnh tìm kiếm đệ quy mà không ghi thư mục thì tìm ở thư mục hiện tại (như Grep của lõi khi thiếu `path`). */
export const SEARCH_DEFAULT_CWD = new Set(['grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'fd', 'find']);
