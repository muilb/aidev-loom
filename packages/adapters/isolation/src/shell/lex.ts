/**
 * Lexer lệnh Bash (Git Bash) / PowerShell, best-effort (02 §7.3, AC-06-17). Mang từ spike S2 (`shell.ts`, cùng gốc
 * `shellLex.ts` của PoC): KHÔNG phải ranh giới bảo mật. Tách lệnh theo `; && || | & \n`, giữ quote, lấy redirect
 * (kèm chiều đọc / ghi), `$(…)` / backtick trả riêng để xét đệ quy.
 */

/** Dấu thay `$` trong chuỗi nháy đơn (không mở biến); đổi lại thành `$` khi trả đường dẫn. */
export const LITERAL_DOLLAR = '\u0001';

/** `cmd`: chuỗi lệnh của `cmd /c` — không có chú thích `#`, `^` là escape, nháy đơn không phải quote. */
export type Dialect = 'bash' | 'powershell' | 'cmd';

export interface Redirect {
  target: string;
  /** `>` `>>` → ghi; `<` → đọc. */
  write: boolean;
}

export interface Segment {
  words: string[];
  redirects: Redirect[];
  /** Đoạn đứng sau `|` (không phải `||`): stdin là output của lệnh trước. */
  pipedIn?: true;
  /** PowerShell: đoạn đứng sau toán tử gọi `&` (từ đầu là tên lệnh, kể cả khi là biến). */
  called?: true;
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
      // `\` + xuống dòng trong "…" là nối dòng: bỏ cả hai.
      if (src[j + 1] !== '\n') out += src[j + 1];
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

/** Vị trí `'` đóng của `$'…'` (bỏ qua `\'`). */
function ansiEnd(src: string, from: number): number {
  let j = from;
  while (j < src.length && src[j] !== "'") j += src[j] === '\\' ? 2 : 1;
  return Math.min(j, src.length);
}

const ANSI_SIMPLE: Record<string, string> = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?' };

/** Giải escape của `$'…'` (bash): `\xHH`, `\NNN` (bát phân), `\uHHHH`, `\UHHHHHHHH`, `\n`… */
function ansiC(s: string): string {
  return s.replace(/\\(x[0-9a-fA-F]{1,2}|u[0-9a-fA-F]{1,4}|U[0-9a-fA-F]{1,8}|[0-7]{1,3}|.)/g, (_m, g: string) => {
    if (/^[xuU]/.test(g)) return String.fromCodePoint(parseInt(g.slice(1), 16));
    if (/^[0-7]/.test(g)) return String.fromCodePoint(parseInt(g, 8));
    return ANSI_SIMPLE[g] ?? `\\${g}`;
  });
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

class Lexer {
  readonly segments: Segment[] = [];
  readonly substitutions: string[] = [];
  private seg: Segment = { words: [], redirects: [] };
  word = '';
  inWord = false;
  /** Từ kế tiếp là đích redirect: `'write'` / `'read'`, hoặc không. */
  redirectNext: 'write' | 'read' | null = null;

  add(s: string): void {
    this.word += s;
    this.inWord = true;
  }

  endWord(): void {
    if (!this.inWord) return;
    if (this.redirectNext) this.seg.redirects.push({ target: this.word, write: this.redirectNext === 'write' });
    else this.seg.words.push(this.word);
    this.word = '';
    this.inWord = false;
    this.redirectNext = null;
  }

  pipeNext(): void {
    this.seg.pipedIn = true;
  }

  callNext(): void {
    this.seg.called = true;
  }

  endSeg(): void {
    this.endWord();
    if (this.seg.words.length || this.seg.redirects.length) this.segments.push(this.seg);
    this.seg = { words: [], redirects: [] };
  }
}

/**
 * `>` / `<`: bỏ số fd đứng trước (`2>`), nuốt `>>` `>&` `>|`; `2>&1` / `>&2` không có đích. Chữ số ngay sau `>` mà không
 * có `&` (`>2/x`) là đích ghi. Trả chỉ số đã đọc tới.
 */
function redirect(lx: Lexer, src: string, i: number): number {
  const write = src[i] === '>';
  if (/^\d$/.test(lx.word) || lx.word === '&' || lx.word === '*') {
    lx.word = '';
    lx.inWord = false;
  }
  lx.endWord();
  let amp = false;
  while (src[i + 1] === '>' || src[i + 1] === '&' || src[i + 1] === '|') {
    if (src[i + 1] === '&') amp = true;
    i++;
  }
  const fd = /^(\d+|-)(?=$|[\s;&|)])/.exec(src.slice(i + 1));
  if (amp && fd) return i + fd[0].length; // 2>&1, >&2, >&-
  lx.redirectNext = write ? 'write' : 'read';
  return i;
}

/** Từ khoá PowerShell viết dính ngoặc (`if(…)`): ngoặc là từ riêng. */
const PS_KEYWORD = /^(if|elseif|while|foreach|switch|until|for|in)$/i;
/** Gọi phương thức (`$x.Foo(`, `[Math]::Max(`): trong ngoặc là đối số, lệnh chỉ nằm ở ngoặc bên trong. */
const isMemberCall = (word: string): boolean => /(\.|::)\w+$/.test(word) && (/[$[\])]/.test(word) || word.includes('\u0000'));

/** PowerShell: ngoặc dính sau từ khác (`[void](…)`, `$x=(…)`, `-not(…)`, `a,(…)`) vẫn chạy lệnh bên trong. */
function innerParen(lx: Lexer, src: string, i: number): void {
  if (!isMemberCall(lx.word)) lx.substitutions.push(src.slice(i + 1, matchParen(src, i)));
}

/** Lex một dòng lệnh. `dialect: powershell` → không có backslash escape (backtick là escape của PS). */
export function lexShell(src: string, dialect: Dialect): Lexed {
  const esc = dialect === 'bash';
  const lx = new Lexer();
  for (let i = 0; i < src.length; i++) {
    const c = src[i] ?? '';
    if (c === '(' && dialect === 'powershell' && PS_KEYWORD.test(lx.word)) lx.endWord();
    if (c === '$' && src[i + 1] === "'" && esc) {
      // `$'…'` của bash: giải escape (`\x7e` = `~`) để được giá trị tĩnh.
      const e = ansiEnd(src, i + 2);
      lx.add(ansiC(src.slice(i + 2, e)).replaceAll('$', LITERAL_DOLLAR));
      i = e;
    } else if (c === '"' || (c === "'" && dialect !== 'cmd')) {
      const [s, e] = readQuoted(src, i, c, esc);
      lx.add(c === '"' ? pullSubstitutions(s, esc, lx.substitutions) : s.replaceAll('$', LITERAL_DOLLAR));
      i = e;
    } else if ((c === '\\' && esc) || (c === '`' && dialect === 'powershell') || (c === '^' && dialect === 'cmd')) {
      // Ký tự escape + xuống dòng (`\r\n` cũng vậy) là nối dòng: bỏ cả hai, từ đang đọc vẫn tiếp tục (`--unsafe-\⏎paths`).
      const nl = src[i + 1] === '\n' ? 1 : src[i + 1] === '\r' && src[i + 2] === '\n' ? 2 : 0;
      if (nl > 0) i += nl;
      else if (i + 1 < src.length) lx.add(src[++i] ?? '');
      else lx.add(c === '\\' ? c : '');
    } else if ((c === '$' && src[i + 1] === '(') || (esc && (c === '<' || c === '>') && src[i + 1] === '(') || (c === '(' && dialect === 'powershell' && (!lx.inWord || lx.word === '@'))) {
      // `$(…)`, `<(…)` / `>(…)` của bash; PowerShell còn có `(…)` / `@(…)` đầu từ (biểu thức con, `(Join-Path $HOME x)`).
      if (c === '(') i--;
      const e = matchParen(src, i + 1);
      lx.substitutions.push(src.slice(i + 2, e));
      lx.add('\u0000');
      i = e;
    } else if (c === '`' && esc) {
      const e = src.indexOf('`', i + 1);
      lx.substitutions.push(src.slice(i + 1, e < 0 ? src.length : e));
      lx.add('\u0000');
      i = e < 0 ? src.length : e;
    } else if (c === '>' || c === '<') {
      i = redirect(lx, src, i);
    } else if ((c === '|' || c === '&') && src[i + 1] === c) {
      lx.endSeg();
      i++;
    } else if (SEP.has(c)) {
      // `|` và `|&` (bash): đoạn kế đọc stdin từ lệnh trước.
      const piped = c === '|' || (c === '&' && src[i - 1] === '|');
      lx.endSeg();
      if (piped) lx.pipeNext();
      if (c === '&' && dialect === 'powershell') lx.callNext();
    } else if (c === ' ' || c === '\t' || c === '\r') {
      lx.endWord();
    } else if (c === '#' && !lx.inWord && dialect !== 'cmd') {
      const e = src.indexOf('\n', i);
      i = e < 0 ? src.length : e - 1;
    } else {
      if (c === '(' && dialect === 'powershell') innerParen(lx, src, i);
      lx.add(c);
    }
  }
  lx.endSeg();
  return { segments: lx.segments, substitutions: lx.substitutions };
}
