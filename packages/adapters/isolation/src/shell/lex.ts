/**
 * Lexer lệnh Bash (Git Bash) / PowerShell, best-effort (02 §7.3, AC-06-17). Mang từ spike S2 (`shell.ts`, cùng gốc
 * `shellLex.ts` của PoC): KHÔNG phải ranh giới bảo mật. Tách lệnh theo `; && || | & \n`, giữ quote, lấy redirect
 * (kèm chiều đọc / ghi), `$(…)` / backtick trả riêng để xét đệ quy. Quote, ngoặc, here-doc: `quotes.ts`.
 */
import { ambiguous, ansiEnd, blockCommentEnd, type Dialect, gitMessage, type Heredoc, heredocAt, heredocBody, hereString, isDouble, isSingle, LITERAL_DOLLAR, matchParen, readBrace, readDouble, readExpandable, readSingle, readTick, takesMessage } from './quotes.ts';

export { type Dialect, LITERAL_DOLLAR };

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
  /** Chỗ không theo được cú pháp → không phân tích được. */
  risks: string[];
  /** Chuỗi / ngoặc mở mà không đóng: lệnh sai cú pháp, shell bỏ dòng đó rồi có thể chạy tiếp dòng sau. */
  unclosed: boolean;
}

const SEP = new Set([';', '&', '|', '\n']);

const ANSI_SIMPLE: Record<string, string> = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?' };

/** Giải escape của `$'…'` (bash): `\xHH`, `\NNN` (bát phân), `\uHHHH`, `\UHHHHHHHH`, `\n`… */
function ansiC(s: string): string {
  return s.replace(/\\(x[0-9a-fA-F]{1,2}|u[0-9a-fA-F]{1,4}|U[0-9a-fA-F]{1,8}|[0-7]{1,3}|.)/g, (_m, g: string) => {
    if (/^[xuU]./.test(g)) return String.fromCodePoint(parseInt(g.slice(1), 16));
    if (/^[0-7]/.test(g)) return String.fromCodePoint(parseInt(g, 8));
    return ANSI_SIMPLE[g] ?? `\\${g}`;
  });
}

class Lexer {
  readonly segments: Segment[] = [];
  readonly substitutions: string[] = [];
  readonly risks: string[] = [];
  readonly sink = { subs: this.substitutions, risks: this.risks };
  /** Here-doc đã mở trên dòng đang đọc, nội dung bắt đầu ở dòng kế. `text`: chỉ là lời ghi cho `git commit -F -`. */
  docs: (Heredoc & { text: boolean })[] = [];
  /** Chỉ số sau ngoặc không quote vừa đọc: `#` ngay sau đó là chú thích. */
  parenEnd = -1;
  /** Đang trong `((…))` của bash (có thể là phép tính, `#` không phải chú thích). */
  arith = false;
  unclosed = false;
  seg: Segment = { words: [], redirects: [] };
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

  dropWord(): void {
    this.word = '';
    this.inWord = false;
  }

  /** Ngoặc không quote ở `i`. */
  paren(c: string, i: number): void {
    if (this.parenEnd === i) this.arith = c === '(';
    this.parenEnd = i + 1;
  }

  /** Thêm các đoạn đã đọc riêng (nội dung here-doc). */
  include(o: Lexed): void {
    this.segments.push(...o.segments);
    this.substitutions.push(...o.substitutions);
    this.risks.push(...o.risks);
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
    this.redirectNext = null;
  }
}

/**
 * `>` / `<`: bỏ số fd đứng trước (`2>`), nuốt `>>` `>&` `>|`; `2>&1` / `>&2` không có đích. Chữ số ngay sau `>` mà không
 * có `&` (`>2/x`) là đích ghi. Trả chỉ số đã đọc tới.
 */
function redirect(lx: Lexer, src: string, i: number): number {
  const write = src[i] === '>';
  if (/^\d$/.test(lx.word) || lx.word === '&' || lx.word === '*') lx.dropWord();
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
  if (!isMemberCall(lx.word)) lx.substitutions.push(src.slice(i + 1, matchParen(src, i, 'powershell', lx.risks)));
}

/** Chuỗi có quote (cả `$'…'`, `${…}` của bash, here-string của PowerShell) mở ở `i`: chỉ số ký tự cuối, `null` = không phải. */
function quoted(lx: Lexer, src: string, i: number, dialect: Dialect): number | null {
  const c = src[i] ?? '';
  if (c === '$' && src[i + 1] === "'" && dialect === 'bash') {
    // `$'…'` của bash: giải escape (`\x7e` = `~`) để được giá trị tĩnh.
    const e = ansiEnd(src, i + 2);
    lx.add(ansiC(src.slice(i + 2, e)).replaceAll('$', LITERAL_DOLLAR));
    return e;
  }
  if (c === '$' && src[i + 1] === '{' && dialect === 'bash') {
    const e = readBrace(src, i, lx.sink);
    lx.add(src.slice(i, e + 1));
    return e;
  }
  if (c === '$' && src[i + 1] === '[' && dialect === 'bash') lx.risks.push('$[…] (cú pháp cũ của $((…)))');
  const hs = c === '@' && dialect === 'powershell' ? hereString(src, i) : null;
  if (hs) {
    lx.add(hs.expand ? readExpandable(hs.body, 0, dialect, lx.sink, () => false)[0] : hs.body.replaceAll('$', LITERAL_DOLLAR));
    return hs.end;
  }
  if (isSingle(c, dialect)) {
    const [s, e] = readSingle(src, i, dialect);
    lx.add(s.replaceAll('$', LITERAL_DOLLAR));
    return e;
  }
  if (!isDouble(c, dialect)) return null;
  const [s, e] = readDouble(src, i, dialect, lx.sink, dialect === 'bash' && takesMessage(lx.seg.words, lx.word));
  lx.add(s);
  return e;
}

/** `$(…)`, `<(…)` / `>(…)`, backtick của bash; PowerShell còn có `(…)` / `@(…)` đầu từ (biểu thức con, `(Join-Path $HOME x)`). */
function substitution(lx: Lexer, src: string, i: number, dialect: Dialect): number | null {
  const c = src[i] ?? '';
  if (c === '`' && dialect === 'bash') {
    const [code, e] = readTick(src, i, false);
    lx.substitutions.push(code);
    lx.add('\u0000');
    return e;
  }
  const ps = c === '(' && dialect === 'powershell' && (!lx.inWord || lx.word === '@');
  if (!ps && !(src[i + 1] === '(' && (c === '$' || (dialect === 'bash' && (c === '<' || c === '>'))))) return null;
  const open = ps ? i : i + 1;
  const e = matchParen(src, open, dialect, lx.risks);
  lx.substitutions.push(src.slice(open + 1, e));
  lx.add('\u0000');
  return e;
}

/** bash `<<DELIM`, `<<< chữ`: stdin có nội dung (redirect đọc, không có file). Trả chỉ số ký tự cuối, `null` = không phải here-doc. */
function heredoc(lx: Lexer, src: string, i: number): number | null {
  if (!src.startsWith('<<', i)) return null;
  const word = src[i + 2] === '<';
  const h = word ? null : heredocAt(src, i);
  if (!h && !word) return null;
  if (/^\d$/.test(lx.word)) lx.dropWord();
  lx.endWord();
  if (!h) {
    lx.redirectNext = 'read'; // `<<< chữ`
    return i + 2;
  }
  lx.docs.push({ ...h, text: gitMessage(lx.seg.words) });
  lx.seg.redirects.push({ target: '/dev/null', write: false });
  return h.end - 1;
}

/**
 * Nội dung các here-doc của dòng vừa hết (`nl` = chỉ số xuống dòng). Đọc riêng, để dấu nháy bên trong không lẫn sang lệnh phía sau;
 * vẫn xét như lệnh (chương trình đọc stdin có thể chạy nó), trừ lời ghi của `git commit` gõ thẳng. Trả chỉ số ký tự cuối.
 */
function heredocs(lx: Lexer, src: string, nl: number): number {
  let at = nl;
  for (const h of lx.docs) {
    const b = heredocBody(src, at + 1, h);
    if (!h.quoted) readExpandable(b.body, 0, 'bash', lx.sink, () => false);
    if (!h.text) lx.include(lexShell(b.body, 'bash'));
    at = b.end;
  }
  lx.docs = [];
  return Math.min(at, src.length);
}

/** Dấu tách lệnh ở `i` (`;`, `&`, `|`, `&&`, `||`, xuống dòng): chỉ số ký tự cuối. */
function separator(lx: Lexer, src: string, i: number, dialect: Dialect): number {
  const c = src[i];
  if ((c === '|' || c === '&') && src[i + 1] === c) {
    lx.endSeg();
    return i + 1;
  }
  // `|` và `|&` (bash): đoạn kế đọc stdin từ lệnh trước.
  const piped = c === '|' || (c === '&' && src[i - 1] === '|');
  lx.endSeg();
  if (piped) lx.pipeNext();
  if (c === '&' && dialect === 'powershell') lx.callNext();
  return c === '\n' && lx.docs.length > 0 ? heredocs(lx, src, i) : i;
}

/** Lex một dòng lệnh. `dialect: powershell` → không có backslash escape (backtick là escape của PS). */
export function lexShell(src: string, dialect: Dialect): Lexed {
  const lx = new Lexer();
  for (let i = 0; i < src.length; i++) {
    const c = src[i] ?? '';
    if (c === '(' && dialect === 'powershell' && PS_KEYWORD.test(lx.word)) lx.endWord();
    const odd = dialect === 'powershell' && (c === '#' || c === '@') ? ambiguous(src, i, dialect) : null;
    if (odd) lx.risks.push(odd);
    const end = quoted(lx, src, i, dialect) ?? substitution(lx, src, i, dialect) ?? (dialect === 'bash' ? heredoc(lx, src, i) : null);
    if (end !== null) {
      lx.unclosed ||= end >= src.length && dialect !== 'cmd';
      i = end;
    }
    else if (c === '<' && src[i + 1] === '#' && dialect === 'powershell') i = blockCommentEnd(src, i);
    else if ((c === '\\' && dialect === 'bash') || (c === '`' && dialect === 'powershell') || (c === '^' && dialect === 'cmd')) {
      // Ký tự escape + xuống dòng (`\r\n` cũng vậy) là nối dòng: bỏ cả hai, từ đang đọc vẫn tiếp tục (`--unsafe-\⏎paths`).
      const nl = src[i + 1] === '\n' ? 1 : src[i + 1] === '\r' && src[i + 2] === '\n' ? 2 : 0;
      if (nl > 0) i += nl;
      else if (i + 1 < src.length) lx.add(src[++i] ?? '');
      else lx.add(c === '\\' ? c : '');
    } else if (c === '>' || c === '<') i = redirect(lx, src, i);
    else if (SEP.has(c)) i = separator(lx, src, i, dialect);
    else if (c === ' ' || c === '\t' || c === '\r') lx.endWord();
    else if (c === '#' && (!lx.inWord || (dialect === 'bash' && lx.parenEnd === i)) && dialect !== 'cmd') {
      if (lx.arith) lx.risks.push('dấu # trong ((…))');
      const e = src.indexOf('\n', i);
      i = e < 0 ? src.length : e - 1;
    } else {
      if (c === '(' && dialect === 'powershell') innerParen(lx, src, i);
      lx.add(c);
      if (c === '(' || c === ')') lx.paren(c, i);
    }
  }
  lx.endSeg();
  return { segments: lx.segments, substitutions: lx.substitutions, risks: lx.risks, unclosed: lx.unclosed };
}
