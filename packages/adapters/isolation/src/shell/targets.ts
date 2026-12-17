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

const SHELL_INTERP: Record<string, { flags: string[]; dialect: Dialect }> = {
  bash: { flags: ['-c'], dialect: 'bash' },
  sh: { flags: ['-c'], dialect: 'bash' },
  powershell: { flags: ['-command', '-c'], dialect: 'powershell' },
  pwsh: { flags: ['-command', '-c'], dialect: 'powershell' },
  cmd: { flags: ['/c', '/k'], dialect: 'powershell' },
};
const CODE_INTERP: Record<string, string[]> = {
  node: ['-e', '--eval', '-p', '--print'],
  python: ['-c'],
  python3: ['-c'],
  py: ['-c'],
  perl: ['-e', '-E'],
  ruby: ['-e'],
  deno: ['eval'],
  bun: ['-e', '--eval'],
};
const CD = new Set(['cd', 'set-location', 'sl', 'chdir', 'pushd', 'push-location']);
const SENSITIVE_WORD = /(^|[\\/])(\.env[^\\/]*|id_[a-z0-9]+|[^\\/]+\.(pem|key|pfx|p12)|\.git-credentials|\.npmrc|credentials(\.json)?|auth\.json)$/i;
const DEV_NULL = /^(\/dev\/(null|stdout|stderr)|nul|\$null)$/i;
const ENV_REF = /\$\{?(env:)?([A-Za-z_][A-Za-z0-9_]*)\}?|%([A-Za-z_][A-Za-z0-9_]*)%/g;
const MAX_DEPTH = 4;

function progName(w: string): string {
  const b = w.replace(/\\/g, '/').split('/').pop() ?? w;
  return b.toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, '');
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
  const v = expandVars(raw, w.vars);
  if (v === null) w.out.opaque.push(`biến không giải được: ${raw}`);
  else w.out.paths.push({ raw: v, cwd: w.cwd, write });
}

function handleInterp(name: string, words: string[], w: Walk): boolean {
  const lower = words.map((x) => x.toLowerCase());
  if ((name === 'powershell' || name === 'pwsh') && lower.some((x) => x.startsWith('-enc') || x === '-e' || x === '-ec')) {
    w.out.opaque.push(`${name} -EncodedCommand`);
    return true;
  }
  const sh = SHELL_INTERP[name];
  if (sh) {
    const at = lower.findIndex((x) => sh.flags.includes(x));
    if (at >= 0) walk(words.slice(at + 1).join(' '), sh.dialect, { ...w, depth: w.depth + 1 });
    return at >= 0;
  }
  const code = CODE_INTERP[name];
  if (code) {
    const at = lower.findIndex((x) => code.includes(x));
    if (at >= 0) w.out.inline.push({ interp: name, code: words[at + 1] ?? '' });
    return at >= 0;
  }
  return false;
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
