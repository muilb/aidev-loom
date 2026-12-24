/**
 * Quote, ngoặc `$(…)`, here-doc / here-string theo đúng cú pháp của từng shell (T-06-54). Lexer cần biết chính xác chuỗi kết
 * thúc ở đâu: đọc lệch một dấu nháy thì lệnh phía sau bị coi là chữ. Chỗ không theo được cú pháp → `risks` (không phân tích được).
 */

/** Dấu thay `$` trong chuỗi nháy đơn (không mở biến); đổi lại thành `$` khi trả đường dẫn. */
export const LITERAL_DOLLAR = '\u0001';

/** `cmd`: chuỗi lệnh của `cmd /c` — không có chú thích `#`, `^` là escape, nháy đơn không phải quote. */
export type Dialect = 'bash' | 'powershell' | 'cmd';

export interface Sink {
  /** Lệnh trong `$(…)` / backtick, để xét đệ quy. */
  subs: string[];
  risks: string[];
}

/** PowerShell coi nháy cong như nháy thẳng. */
const SMART_SINGLE = '\u2018\u2019\u201a\u201b';
const SMART_DOUBLE = '\u201c\u201d\u201e';
export const isSingle = (c: string, d: Dialect): boolean => (c === "'" && d !== 'cmd') || (c !== '' && d === 'powershell' && SMART_SINGLE.includes(c));
export const isDouble = (c: string, d: Dialect): boolean => c === '"' || (c !== '' && d === 'powershell' && SMART_DOUBLE.includes(c));

/** Chuỗi nháy đơn mở ở `i`: [nội dung, vị trí nháy đóng]. PowerShell: `''` là một dấu nháy. */
export function readSingle(src: string, i: number, d: Dialect): [string, number] {
  let out = '';
  let j = i + 1;
  for (; j < src.length; j++) {
    if (isSingle(src[j] ?? '', d)) {
      if (d !== 'powershell' || !isSingle(src[j + 1] ?? '', d)) break;
      j++;
    }
    out += src[j];
  }
  return [out, Math.min(j, src.length)];
}

/** Vị trí `'` đóng của `$'…'`, `from` = ký tự đầu của nội dung (bỏ qua `\'`). */
export function ansiEnd(src: string, from: number): number {
  let j = from;
  while (j < src.length && src[j] !== "'") j += src[j] === '\\' ? 2 : 1;
  return Math.min(j, src.length);
}

/** bash: backtick mở ở `i` → [lệnh bên trong đã bỏ escape, vị trí backtick đóng]. `inDouble`: nằm trong `"…"` (`\\"` cũng bỏ escape). */
export function readTick(src: string, i: number, inDouble: boolean): [string, number] {
  let j = i + 1;
  while (j < src.length && src[j] !== '`') j += src[j] === '\\' ? 2 : 1;
  j = Math.min(j, src.length);
  return [src.slice(i + 1, j).replace(inDouble ? /\\([`$\\"])/g : /\\([`$\\])/g, '$1'), j];
}

export interface Heredoc {
  delim: string;
  /** Dấu kết thúc có quote: nội dung là chữ, không mở biến hay `$(…)`. */
  quoted: boolean;
  /** `<<-`: bỏ tab đầu dòng. */
  tabs: boolean;
  /** Chỉ số ngay sau dấu kết thúc. */
  end: number;
}

/** `<<DELIM` của bash ở `i` (không phải `<<<`). */
export function heredocAt(src: string, i: number): Heredoc | null {
  const m = /^<<(-?)[ \t]*((?:'[^'\n]*'|"[^"\n]*"|\\[^\n]|[^\s;&|<>()'"\\])+)/.exec(src.slice(i, i + 200));
  if (!m) return null;
  const raw = m[2] ?? '';
  return { delim: raw.replace(/'([^']*)'|"([^"]*)"|\\(.)/g, '$1$2$3'), quoted: /['"\\]/.test(raw), tabs: m[1] === '-', end: i + m[0].length };
}

/**
 * Nội dung here-doc, `from` = đầu dòng ngay sau dòng lệnh: [nội dung, chỉ số sau dòng kết thúc]. `early`: có dòng bắt đầu
 * bằng dấu kết thúc rồi có chữ khác (`EOF)`), mà bash kết thúc sớm ở đó khi here-doc nằm trong `$(…)`.
 */
export function heredocBody(src: string, from: number, h: Heredoc): { body: string; end: number; early: boolean } {
  let at = from;
  let early = false;
  while (at < src.length) {
    const nl = src.indexOf('\n', at);
    const stop = nl < 0 ? src.length : nl;
    const line = h.tabs ? src.slice(at, stop).replace(/^\t+/, '') : src.slice(at, stop);
    if (line === h.delim) return { body: src.slice(from, at), end: stop, early };
    early ||= line.trimStart().startsWith(h.delim);
    at = stop + 1;
  }
  return { body: src.slice(from), end: src.length, early };
}

/** PowerShell: here-string `@'⏎…⏎'@` / `@"⏎…⏎"@` ở `i` (dấu `@`): nội dung và vị trí ký tự cuối. */
export function hereString(src: string, i: number): { body: string; end: number; expand: boolean } | null {
  const q = src[i + 1] ?? '';
  const expand = isDouble(q, 'powershell');
  if (!/[\s;&|(){}[\],=]/.test(src[i - 1] ?? ' ')) return null;
  if (!expand && !isSingle(q, 'powershell')) return null;
  const head = /^[ \t]*\r?\n/.exec(src.slice(i + 2));
  if (!head) return null;
  const from = i + 2 + head[0].length;
  // Dòng kết thúc có thể ngay sau dòng mở (nội dung rỗng).
  for (let at = from - 1; at >= 0; at = src.indexOf('\n', at + 1)) {
    const c = src[at + 1] ?? '';
    if ((expand ? isDouble(c, 'powershell') : isSingle(c, 'powershell')) && src[at + 2] === '@') return { body: src.slice(from, Math.max(from, at)).replace(/\r$/, ''), end: at + 2, expand };
  }
  return { body: src.slice(from), end: src.length, expand };
}

/** Ký tự có thể mở / đóng chuỗi, ngoặc hay chú thích. */
const SYNTAX = /['"`()\u2018-\u201e]|#>/;

/**
 * Chỗ hai cách đọc cho ra ranh giới chuỗi khác nhau: `#` dính sau ngoặc / nháy đóng (chú thích hay một phần của từ) và `@'` dính sau từ
 * khác ở PowerShell. Chỉ là rủi ro khi phần sau của dòng có dấu mở / đóng chuỗi.
 */
export function ambiguous(src: string, j: number, d: Dialect): string | null {
  const prev = src[j - 1] ?? '';
  const nl = src.indexOf('\n', j);
  const rest = src.slice(j + 1, nl < 0 ? undefined : nl);
  if (src[j] === '#' && (d === 'powershell' ? /[)}\]'"\u2018-\u201e]/ : /\)/).test(prev) && SYNTAX.test(rest)) return 'dấu # dính sau ngoặc / nháy đóng';
  return d === 'powershell' && src[j] === '@' && !/[\s;&|(){}[\],=]/.test(prev || ' ') && /^['"\u2018-\u201e][ \t]*\r?$/.test(rest) ? 'here-string dính sau từ khác' : null;
}

/** Bỏ qua chuỗi / chú thích bắt đầu ở `j` (ngoài nháy): chỉ số ký tự cuối, hoặc `null` nếu là ký tự thường. */
function skipQuoted(src: string, j: number, d: Dialect, risks: string[]): number | null {
  const c = src[j] ?? '';
  const ps = d === 'powershell';
  const odd = c === '#' || c === '@' ? ambiguous(src, j, d) : null;
  if (odd) risks.push(odd);
  if ((c === '\\' && d === 'bash') || (c === '`' && ps)) return j + 1;
  if (c === '$' && src[j + 1] === "'" && d === 'bash') return ansiEnd(src, j + 2);
  if (c === '`' && d === 'bash') return readTick(src, j, false)[1];
  if (c === '$' && src[j + 1] === '{' && d === 'bash') return readBrace(src, j, { subs: [], risks });
  const hs = c === '@' && ps ? hereString(src, j) : null;
  if (hs) return hs.end;
  if (isSingle(c, d)) return readSingle(src, j, d)[1];
  if (isDouble(c, d)) return readDouble(src, j, d, { subs: [], risks })[1];
  if (c === '<' && src[j + 1] === '#' && ps) return blockCommentEnd(src, j);
  if (c === '#' && d !== 'cmd' && (ps ? /[\s;&|(){}]/ : /[\s;&|()]/).test(src[j - 1] ?? ' ')) {
    const nl = src.indexOf('\n', j);
    return nl < 0 ? src.length : nl - 1;
  }
  return null;
}

/** PowerShell `<# … #>`: chỉ số ký tự cuối của chú thích. */
export function blockCommentEnd(src: string, i: number): number {
  const e = src.indexOf('#>', i + 2);
  return e < 0 ? src.length : e + 1;
}

/** Ngoặc đóng ứng với ngoặc mở ở `open` (bỏ qua ngoặc trong chuỗi, chú thích, here-doc); không có → hết chuỗi. */
export function matchParen(src: string, open: number, d: Dialect, risks: string[]): number {
  let depth = 0;
  let docs: Heredoc[] = [];
  const arith = d === 'bash' && src[open + 1] === '(';
  for (let j = open; j < src.length; j++) {
    const skip = skipQuoted(src, j, d, risks);
    if (skip !== null) {
      j = skip;
      continue;
    }
    const c = src[j];
    if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return caseRisk(src.slice(open, j), d, risks, j);
    else if (d === 'bash' && c === '<' && src[j + 1] === '<') {
      const h = src[j + 2] === '<' ? null : heredocAt(src, j);
      if (h) docs.push(h);
      j = h ? h.end - 1 : j + 2;
    } else if (c === '\n' && docs.length > 0) {
      if (arith) risks.push('here-doc hay phép dịch bit trong $((…)) nhiều dòng');
      for (const h of docs) {
        const b = heredocBody(src, j + 1, h);
        if (b.early) risks.push(`here-doc trong $(…) có dòng bắt đầu bằng ${h.delim}`);
        j = b.end;
      }
      j--;
      docs = [];
    }
  }
  return src.length;
}

/** `$(case x in a) …)`: ngoặc của mẫu `case` không có ngoặc mở nên không biết chắc `$(…)` hết ở đâu. */
function caseRisk(inner: string, d: Dialect, risks: string[], end: number): number {
  if (d === 'bash' && /(^|[\s;&|({])case\s/.test(inner)) risks.push('case trong $(…)');
  return end;
}

/** Ký tự sau escape trong `"…"` (hay here-string `@"`): [chữ, số ký tự đã đọc], `null` = không phải escape. */
function escaped(src: string, j: number, d: Dialect): [string, number] | null {
  const n = src[j + 1] ?? '';
  // bash: backslash chỉ escape $ ` " \ và xuống dòng; còn lại giữ nguyên (`"C:\x"` vẫn là `C:\x`).
  if (d === 'bash' && src[j] === '\\' && n !== '' && '$`"\\\n'.includes(n)) return [n === '\n' ? '' : n === '$' ? LITERAL_DOLLAR : n, 2];
  if (d !== 'powershell' || src[j] !== '`') return null;
  return [n === '$' ? LITERAL_DOLLAR : n === 'n' ? '\n' : n === 't' ? '\t' : n, 2];
}

/**
 * Nội dung mở biến được (trong `"…"`, here-string, here-doc), từ `j`, tới khi `done`: `$(…)` và backtick của bash đưa vào `subs`,
 * thay bằng dấu NUL. `literal`: chỗ `$(cat <<'EOF' …)` được đọc thành chữ.
 */
export function readExpandable(src: string, from: number, d: Dialect, sink: Sink, done: (j: number) => boolean, literal = false): [string, number] {
  let out = '';
  let j = from;
  while (j < src.length && !done(j)) {
    const e = escaped(src, j, d);
    const c = src[j] ?? '';
    if (e) {
      out += e[0];
      j += e[1];
    } else if (c === '$' && src[j + 1] === '(') {
      const doc = literal ? catHeredoc(src, j) : null;
      const end = doc ? doc.end : matchParen(src, j + 1, d, sink.risks);
      if (!doc) sink.subs.push(src.slice(j + 2, end));
      out += doc ? doc.text.replaceAll('$', LITERAL_DOLLAR) : '\u0000';
      j = end + 1;
    } else if (c === '`' && d === 'bash') {
      const [code, end] = readTick(src, j, true);
      sink.subs.push(code);
      out += '\u0000';
      j = end + 1;
    } else if (d === 'powershell' && isDouble(c, d)) {
      // `""` trong chuỗi PowerShell là một dấu nháy (một dấu thì `done` đã dừng, trừ here-string).
      out += '"';
      j += isDouble(src[j + 1] ?? '', d) ? 2 : 1;
    } else {
      out += c;
      j++;
    }
  }
  return [out, Math.min(j, src.length)];
}

/** bash: `}` đóng của `${…}` mở ở `i` (ngoài nháy): bên trong, dấu cách, `;`, `#` là chữ; `$(…)` / backtick vẫn chạy → `subs`. */
export function readBrace(src: string, i: number, sink: Sink): number {
  let j = i + 2;
  for (; j < src.length && src[j] !== '}'; j++) {
    const c = src[j] ?? '';
    if (c === '\\') j++;
    else if (c === '$' && src[j + 1] === '{') j = readBrace(src, j, sink);
    else if (c === '$' && src[j + 1] === "'") j = ansiEnd(src, j + 2);
    else if ((c === '$' || c === '<' || c === '>') && src[j + 1] === '(') {
      const e = matchParen(src, j + 1, 'bash', sink.risks);
      sink.subs.push(src.slice(j + 2, e));
      j = e;
    } else if (c === '`') {
      const [code, e] = readTick(src, j, false);
      sink.subs.push(code);
      j = e;
    } else if (c === "'") j = readSingle(src, j, 'bash')[1];
    else if (c === '"') j = readDouble(src, j, 'bash', sink)[1];
  }
  return Math.min(j, src.length);
}

/** Chuỗi `"…"` mở ở `i`: [nội dung, vị trí nháy đóng]. */
export function readDouble(src: string, i: number, d: Dialect, sink: Sink, literal = false): [string, number] {
  const closes = (j: number): boolean => isDouble(src[j] ?? '', d) && !(d === 'powershell' && isDouble(src[j + 1] ?? '', d));
  return readExpandable(src, i + 1, d, sink, closes, literal);
}

/**
 * `$(cat <<'EOF'⏎…⏎EOF⏎)` ở `i`: chỉ in nội dung here-doc, nên giá trị là chữ biết trước (Claude Code viết lời ghi commit nhiều dòng như
 * vậy). Chỉ nhận đúng dạng này: `cat` không đối số, một here-doc, nội dung không có gì được mở, không dòng nào bắt đầu bằng dấu
 * kết thúc ngoài dòng cuối (bash có thể dừng sớm ở đó). Khác đi → `null` (xét như `$(…)` thường).
 */
function catHeredoc(src: string, i: number): { text: string; end: number } | null {
  const head = /^\$\([ \t]*cat[ \t]+(?=<<)/.exec(src.slice(i, i + 80));
  const h = head ? heredocAt(src, i + head[0].length) : null;
  if (!h || h.tabs || !/^[A-Za-z_]\w*$/.test(h.delim)) return null;
  const nl = /^[ \t]*\n/.exec(src.slice(h.end));
  if (!nl) return null;
  const b = heredocBody(src, h.end + nl[0].length, h);
  const close = /^[ \t\n]*\)/.exec(src.slice(b.end));
  if (b.early || !close || b.body.includes('\r') || b.body.includes('\u0000') || (!h.quoted && /[$`\\]/.test(b.body))) return null;
  return { text: b.body.replace(/\n+$/, ''), end: b.end + close[0].length - 1 };
}

const CONTROL = /^(then|do|else|\{|!|time|if|while|until)$/;
/** Lệnh con git nhận lời ghi. */
const MESSAGE_SUB = /^(commit|tag|merge|notes|stash)$/;

/**
 * Các từ đã đọc của đoạn là `git commit …` gõ thẳng (sau từ điều khiển / phép gán): `true`. Có lệnh bọc hay `eval` thì không, vì chữ
 * có thể được chạy lại như lệnh.
 */
export function gitMessage(words: readonly string[]): boolean {
  const k = words.findIndex((w) => !CONTROL.test(w) && !/^[A-Za-z_]\w*=/.test(w));
  if (words[k] !== 'git') return false;
  const sub = words.slice(k + 1).find((w, i, a) => !w.startsWith('-') && !/^-[cC]$/.test(a[i - 1] ?? ''));
  return sub !== undefined && MESSAGE_SUB.test(sub);
}

/** Từ kế (hay từ đang đọc `word`) là giá trị của `-m` / `--message` trong `git commit` gõ thẳng. */
export function takesMessage(words: readonly string[], word: string): boolean {
  if (!gitMessage(words)) return false;
  return word === '' ? /^(-[a-zA-Z]*m|--message)$/.test(words.at(-1) ?? '') : word === '--message=' || /^-[a-zA-Z]*m$/.test(word);
}
