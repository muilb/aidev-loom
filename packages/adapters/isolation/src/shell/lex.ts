/**
 * Lexer lệnh Bash (Git Bash) / PowerShell, best-effort (02 §7.3, AC-06-17). Mang từ spike S2 (`shell.ts`, cùng gốc
 * `shellLex.ts` của PoC): KHÔNG phải ranh giới bảo mật. Tách lệnh theo `; && || | & \n`, giữ quote, lấy redirect
 * (kèm chiều đọc / ghi), `$(…)` / backtick trả riêng để xét đệ quy.
 */

export type Dialect = 'bash' | 'powershell';

export interface Redirect {
  target: string;
  /** `>` `>>` → ghi; `<` → đọc. */
  write: boolean;
}

export interface Segment {
  words: string[];
  redirects: Redirect[];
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

  endSeg(): void {
    this.endWord();
    if (this.seg.words.length || this.seg.redirects.length) this.segments.push(this.seg);
    this.seg = { words: [], redirects: [] };
  }
}

/** `>` / `<`: bỏ số fd đứng trước (`2>`), nuốt `>>` `>&`; `2>&1` không có đích. Trả chỉ số đã đọc tới. */
function redirect(lx: Lexer, src: string, i: number): number {
  const write = src[i] === '>';
  if (/^\d$/.test(lx.word) || lx.word === '&') {
    lx.word = '';
    lx.inWord = false;
  }
  lx.endWord();
  while (src[i + 1] === '>' || src[i + 1] === '&') i++;
  if (/\d/.test(src[i + 1] ?? '')) return i + 1; // 2>&1
  lx.redirectNext = write ? 'write' : 'read';
  return i;
}

/** Lex một dòng lệnh. `dialect: powershell` → không có backslash escape (backtick là escape của PS). */
export function lexShell(src: string, dialect: Dialect): Lexed {
  const esc = dialect === 'bash';
  const lx = new Lexer();
  for (let i = 0; i < src.length; i++) {
    const c = src[i] ?? '';
    if (c === "'" || c === '"') {
      const [s, e] = readQuoted(src, i, c, esc);
      lx.add(c === '"' ? pullSubstitutions(s, esc, lx.substitutions) : s);
      i = e;
    } else if ((c === '\\' && esc) || (c === '`' && !esc)) {
      if (i + 1 < src.length) lx.add(src[++i] ?? '');
      else lx.add(c === '\\' ? c : '');
    } else if (c === '$' && src[i + 1] === '(') {
      const e = matchParen(src, i + 1);
      lx.substitutions.push(src.slice(i + 2, e));
      lx.add('\u0000');
      i = e;
    } else if (c === '`') {
      const e = src.indexOf('`', i + 1);
      lx.substitutions.push(src.slice(i + 1, e < 0 ? src.length : e));
      i = e < 0 ? src.length : e;
    } else if (c === '>' || c === '<') {
      i = redirect(lx, src, i);
    } else if (SEP.has(c)) {
      lx.endSeg();
    } else if (c === ' ' || c === '\t' || c === '\r') {
      lx.endWord();
    } else if (c === '#' && !lx.inWord) {
      const e = src.indexOf('\n', i);
      i = e < 0 ? src.length : e - 1;
    } else {
      lx.add(c);
    }
  }
  lx.endSeg();
  return { segments: lx.segments, substitutions: lx.substitutions };
}
