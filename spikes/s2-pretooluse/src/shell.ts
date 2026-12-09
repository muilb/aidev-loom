/**
 * S2 — lexer lệnh Bash / PowerShell best-effort (02 §7.3, tham khảo `shellLex.ts` + `g0.ts` của PoC; bản rút gọn
 * để đánh giá khả thi, KHÔNG phải ranh giới bảo mật). Tách lệnh theo `; && || | & \n`, giữ quote, lấy redirect,
 * `$(…)`/backtick được trả riêng để xét đệ quy. Sau đó `extractShellTargets` dò:
 *  - đối số trông như đường dẫn (có `/` `\` `~`, bắt đầu bằng `.`, hoặc tên nhạy cảm như `.env`, `id_rsa`);
 *  - `cd`/`Set-Location`/`pushd` để đổi cwd cho các lệnh sau;
 *  - lệnh thông dịch inline (`node -e`, `python -c`, `powershell -Command`, `bash -c`, `cmd /c`) — chuỗi lệnh của shell
 *    được lex đệ quy; code JS/Python được trả về để quyết định (đọc file → deny khi `readScope: worktree`).
 */

export type Dialect = 'bash' | 'powershell';

export interface Segment {
  words: string[];
  redirects: string[];
}

export interface Lexed {
  segments: Segment[];
  substitutions: string[];
}

const SEP = new Set([';', '&', '|', '\n']);

/** Đọc một chuỗi trong quote, trả [nội dung, chỉ số kết thúc]. */
function readQuoted(src: string, i: number, q: string, esc: boolean): [string, number] {
  let out = '';
  let j = i + 1;
  while (j < src.length && src[j] !== q) {
    // bash: trong "…" backslash chỉ escape $ ` " \ và xuống dòng; còn lại giữ nguyên (`"C:\x"` vẫn là `C:\x`).
    if (esc && q === '"' && src[j] === '\\' && '$`"\\\n'.includes(src[j + 1] ?? '')) {
      out += src[j + 1];
      j += 2;
      continue;
    }
    if (!esc && q === "'" && src[j] === "'" && src[j + 1] === "'") {
      out += "'";
      j += 2;
      continue;
    }
    out += src[j];
    j++;
  }
  return [out, j];
}

function matchParen(src: string, open: number): number {
  let depth = 0;
  for (let j = open; j < src.length; j++) {
    if (src[j] === '(') depth++;
    else if (src[j] === ')' && --depth === 0) return j;
  }
  return src.length;
}

/** `$(…)` (và backtick ở bash) bên trong chuỗi `"…"`: đưa vào `subs`, thay bằng dấu NUL (từ không còn giá trị tĩnh). */
function pullSubstitutions(s: string, esc: boolean, subs: string[]): string {
  let out = '';
  for (let j = 0; j < s.length; j++) {
    if (s[j] === '$' && s[j + 1] === '(') {
      const e = matchParen(s, j + 1);
      subs.push(s.slice(j + 2, e));
      out += '\u0000';
      j = e;
    } else if (esc && s[j] === '`') {
      const e = s.indexOf('`', j + 1);
      subs.push(s.slice(j + 1, e < 0 ? s.length : e));
      out += '\u0000';
      j = e < 0 ? s.length : e;
    } else out += s[j];
  }
  return out;
}

/** Lex một dòng lệnh. `dialect: powershell` → không có backslash escape (backtick là escape của PS). */
export function lexShell(src: string, dialect: Dialect): Lexed {
  const esc = dialect === 'bash';
  const segments: Segment[] = [];
  const substitutions: string[] = [];
  let seg: Segment = { words: [], redirects: [] };
  let word = '';
  let inWord = false;
  let redirectNext = false;
  const endWord = () => {
    if (!inWord) return;
    if (redirectNext) seg.redirects.push(word);
    else seg.words.push(word);
    word = '';
    inWord = false;
    redirectNext = false;
  };
  const endSeg = () => {
    endWord();
    if (seg.words.length || seg.redirects.length) segments.push(seg);
    seg = { words: [], redirects: [] };
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i] ?? '';
    if (c === "'" || c === '"') {
      const [s, e] = readQuoted(src, i, c, esc);
      word += c === '"' ? pullSubstitutions(s, esc, substitutions) : s;
      inWord = true;
      i = e;
    } else if (c === '\\' && esc && i + 1 < src.length) {
      word += src[++i];
      inWord = true;
    } else if (c === '`' && !esc) {
      if (i + 1 < src.length) word += src[++i];
      inWord = true;
    } else if (c === '$' && src[i + 1] === '(') {
      const e = matchParen(src, i + 1);
      substitutions.push(src.slice(i + 2, e));
      inWord = true;
      word += '\u0000';
      i = e;
    } else if (c === '`' && esc) {
      const e = src.indexOf('`', i + 1);
      substitutions.push(src.slice(i + 1, e < 0 ? src.length : e));
      i = e < 0 ? src.length : e;
    } else if (c === '>' || c === '<') {
      if (/^\d$/.test(word) || word === '&') {
        word = '';
        inWord = false;
      }
      endWord();
      while (src[i + 1] === '>' || src[i + 1] === '&') i++;
      if (/\d/.test(src[i + 1] ?? '')) i++; // 2>&1
      else redirectNext = true;
    } else if (SEP.has(c)) {
      endSeg();
    } else if (c === ' ' || c === '\t' || c === '\r') {
      endWord();
    } else if (c === '#' && !inWord) {
      const e = src.indexOf('\n', i);
      i = e < 0 ? src.length : e - 1;
    } else {
      word += c;
      inWord = true;
    }
  }
  endSeg();
  return { segments, substitutions };
}

export interface ShellTargets {
  /** Đường dẫn thô + cwd tại thời điểm dùng (sau `cd`). */
  paths: { raw: string; cwd: string }[];
  /** Code inline của trình thông dịch không phải shell (JS/Python/…). */
  inline: { interp: string; code: string }[];
  /** Thứ không phân tích được (EncodedCommand, `$(…)` trong đường dẫn…). */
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

const DEV_NULL = /^(\/dev\/(null|stdout|stderr)|nul|\$null)$/i;
const ENV_REF = /\$\{?(env:)?([A-Za-z_][A-Za-z0-9_]*)\}?|%([A-Za-z_][A-Za-z0-9_]*)%/g;

/** Thay biến môi trường đã biết; còn biến lạ → null. */
export function expandVars(w: string, vars: Record<string, string>): string | null {
  let bad = false;
  const out = w.replace(ENV_REF, (_m, _e, a: string | undefined, b: string | undefined) => {
    const name = (a ?? b ?? '').toUpperCase();
    const v = vars[name];
    if (v === undefined) bad = true;
    return v ?? '';
  });
  return bad ? null : out;
}

interface Walk {
  cwd: string;
  vars: Record<string, string>;
  out: ShellTargets;
  depth: number;
}

function addPath(raw: string, w: Walk): void {
  if (DEV_NULL.test(raw)) return;
  if (raw.includes('\u0000')) {
    w.out.opaque.push(`substitution trong đường dẫn: ${raw.split('\u0000').join('$(…)')}`);
    return;
  }
  const v = expandVars(raw, w.vars);
  if (v === null) w.out.opaque.push(`biến không giải được: ${raw}`);
  else w.out.paths.push({ raw: v, cwd: w.cwd });
}

function handleInterp(name: string, words: string[], w: Walk): boolean {
  const lower = words.map((x) => x.toLowerCase());
  if (name === 'powershell' || name === 'pwsh') {
    if (lower.some((x) => x.startsWith('-enc') || x === '-e' || x === '-ec')) {
      w.out.opaque.push(`${name} -EncodedCommand`);
      return true;
    }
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

function walk(src: string, dialect: Dialect, w: Walk): void {
  if (w.depth > 4) {
    w.out.opaque.push('lồng quá sâu');
    return;
  }
  const lx = lexShell(src, dialect);
  for (const s of lx.substitutions) walk(s, dialect, { ...w, depth: w.depth + 1 });
  for (const seg of lx.segments) {
    for (const r of seg.redirects) addPath(r, w);
    const [prog, ...args] = seg.words;
    if (prog === undefined) continue;
    const name = progName(prog);
    if (CD.has(name)) {
      const dest = args.find((a) => !a.startsWith('-')) ?? '~';
      addPath(dest, w);
      const v = expandVars(dest, w.vars);
      if (v !== null) w.cwd = v.startsWith('~') || /^([a-z]:|[\\/])/i.test(v) ? v : `${w.cwd}\\${v}`;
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
export function extractShellTargets(command: string, dialect: Dialect, cwd: string, vars: Record<string, string>): ShellTargets {
  const out: ShellTargets = { paths: [], inline: [], opaque: [] };
  walk(command, dialect, { cwd, vars, out, depth: 0 });
  return out;
}

/** Code inline có dấu hiệu đọc file / gọi process (JS, Python…). */
export function inlineReadsFiles(code: string): boolean {
  return /readFile|createReadStream|openSync|\bopen\s*\(|fs\.|require\(['"](node:)?fs|child_process|execSync|spawn|subprocess|os\.system|Path\(|pathlib|Get-Content|\[IO\.File\]/i.test(code);
}
