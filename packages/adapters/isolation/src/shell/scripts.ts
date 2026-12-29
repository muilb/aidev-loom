/**
 * Script của `sed` / `awk` có thể chạy lệnh, đọc và ghi file mà bộ dò không thấy trong đối số (review #211 lần 4) —
 * cùng loại với `InvokeScript` của PowerShell. Phát hiện → không phân tích được (lõi deny); script chỉ lọc / thay thì
 * vẫn cho (`sed -n '1,20p'`, `sed -i 's/a/b/' f`, `awk '{print $1}'`).
 *  - `sed`: lệnh `e` (chạy shell), `r` / `R` (đọc file), `w` / `W` (ghi file), cờ `e` / `w` của `s///`; script trong
 *    file (`-f`) không đọc được. `--sandbox` (GNU) cấm chính các lệnh này → cho.
 *  - `awk` / `gawk`: `system(`, ống `|` (`print | "sh"`, `"cmd" | getline`), `getline < file`, `print > file`,
 *    `@load` / `@include`, gọi gián tiếp `@f(`, `ARGV`; chương trình trong file (`-f`, `-E`, `-i`, `-l`) không đọc được.
 */

import { LITERAL_DOLLAR } from './lex.ts';

/** Lexer đánh dấu `$` trong nháy đơn (không mở biến); script thấy `$` thật. */
const literal = (a: string): string => a.split(LITERAL_DOLLAR).join('$');

/** Bỏ qua tới sau dấu phân cách `d` kế tiếp không bị escape (bắt đầu ở `i`). */
function past(s: string, i: number, d: string): number {
  let k = i;
  while (k < s.length && s[k] !== d) k += s[k] === '\\' ? 2 : 1;
  return k + 1;
}

/** Bỏ địa chỉ (`1`, `$`, `/re/I`, `\%re%`, `1,+3`, `0~2`) ở đầu một lệnh sed; trả vị trí sau địa chỉ. */
function skipAddress(s: string, start: number): number {
  let i = start;
  for (let k = 0; k < 2; k++) {
    const c = s[i] ?? '';
    if (/[0-9]/.test(c)) while (/[0-9~]/.test(s[i] ?? '')) i++;
    else if (c === '$') i++;
    else if (c === '/') i = past(s, i + 1, '/');
    else if (c === '\\' && i + 1 < s.length) i = past(s, i + 2, s[i + 1] ?? '');
    else if (k === 1 && /[+~]/.test(c)) for (i++; /[0-9]/.test(s[i] ?? ''); ) i++;
    while (/[IM]/.test(s[i] ?? '') && c !== '$' && !/[0-9]/.test(c)) i++;
    while (s[i] === ' ' || s[i] === '\t') i++;
    if (k === 1 || s[i] !== ',') break;
    i++;
    while (s[i] === ' ' || s[i] === '\t') i++;
  }
  return i;
}

/** Script sed có lệnh chạy shell / đọc / ghi file. */
export function sedScriptRisky(s: string): boolean {
  let i = 0;
  while (i < s.length) {
    while (/[\s;{}!]/.test(s[i] ?? '') && i < s.length) i++;
    if (i >= s.length) break;
    i = skipAddress(s, i);
    while (/[\s!]/.test(s[i] ?? '') && i < s.length) i++;
    const c = s[i++] ?? '';
    if (c === '{') continue; // khối lệnh sau địa chỉ: `1{r x}`
    if ('eRrWw'.includes(c) && c !== '') return true;
    if (c === 's' || c === 'y') {
      const d = s[i] ?? '';
      i = past(s, past(s, i + 1, d), d);
      const flags = /^[^;}\n]*/.exec(s.slice(i))?.[0] ?? '';
      if (c === 's' && /[ew]/.test(flags)) return true;
      i += flags.length;
      continue;
    }
    // `a` / `i` / `c` mang văn bản tới dòng không kết thúc bằng `\` (`a\⏎text`); lệnh khác tới `;` / `}` / xuống dòng.
    if ('aic'.includes(c)) {
      while (i < s.length && s[i] !== '\n') i += s[i] === '\\' ? 2 : 1;
      continue;
    }
    const m = /[;}\n]/.exec(s.slice(i));
    i = m ? i + m.index + 1 : s.length;
  }
  return false;
}

/** Lý do không phân tích được của một lệnh `sed`, hoặc `null`. */
export function sedRisk(raw: readonly string[]): string | null {
  const args = raw.map(literal);
  if (args.includes('--sandbox')) return null;
  const scripts: string[] = [];
  const explicit = args.some((a) => /^(-[nrsEzu]*e|--expression)/.test(a));
  let positional = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    if (/^(-[nrsEzu]*f|--file)/.test(a)) return 'sed -f: script trong file không kiểm được';
    const e = /^-[nrsEzu]*e(.*)$/s.exec(a);
    if (e) scripts.push(e[1] !== '' ? (e[1] ?? '') : (args[++i] ?? ''));
    else if (a === '--expression') scripts.push(args[++i] ?? '');
    else if (a.startsWith('--expression=')) scripts.push(a.slice('--expression='.length));
    else if (a === '-l' || a === '--line-length') i++;
    else if (!a.startsWith('-') && !explicit && !positional) {
      scripts.push(a);
      positional = true;
    }
  }
  return scripts.some(sedScriptRisky) ? 'script sed chạy lệnh / đọc / ghi file (e, r, R, w, W, s///e|w)' : null;
}

/** Từ khoá awk mà sau nó `/` chắc chắn mở regex (gawk cũng đọc như vậy). */
const AWK_RE_KEYWORD = /(^|[^\w])(print|printf|return|in|case)$/;

/**
 * Xoá chuỗi và regex literal của awk trong một lượt (chuỗi trong regex không phải chuỗi, `/` trong chuỗi không mở regex).
 * `/` chỉ coi là regex khi chắc chắn (đầu chương trình, sau toán tử / `(` / `,` / `{` / `}` / `;` / xuống dòng, sau
 * `print`…); không chắc → coi là phép chia, bộ dò thấy nhiều code hơn (chỉ thêm từ chối nhầm). `ambiguous`: có chuỗi
 * chứa `/`, regex chứa `"`, hay chuỗi không đóng: cách đọc có thể khác awk → kiểm thêm trên văn bản gốc (review #211
 * lần 5: `/"/{system("id")} /"/` từng giấu `system(`).
 */
export function awkLiterals(prog: string): { code: string; ambiguous: boolean } {
  let code = '';
  let ambiguous = false;
  for (let i = 0; i < prog.length; ) {
    const c = prog[i] ?? '';
    const prev = code.replace(/[ \t]+$/, '');
    const last = prev.at(-1) ?? '';
    const reStart = c === '/' && (prev === '' || (/[(,{};~!&|=<>?:*%^\n]/.test(last)) || (/[+-]/.test(last) && prev.at(-2) !== last) || AWK_RE_KEYWORD.test(prev));
    if (c !== '"' && !reStart) {
      code += c;
      i++;
      continue;
    }
    let k = i + 1;
    while (k < prog.length && prog[k] !== c && prog[k] !== '\n') k += prog[k] === '\\' ? 2 : 1;
    const body = prog.slice(i + 1, k);
    if (prog[k] !== c || body.includes(c === '"' ? '/' : '"')) ambiguous = true;
    code += c === '"' ? '""' : '//';
    i = k + 1;
  }
  return { code, ambiguous };
}

/** Ống / redirect / getline từ file trong code đã xoá literal. */
function awkIoRisky(code: string): boolean {
  if (/\bgetline\b[^;{}\n]*</.test(code)) return true;
  if (/\|/.test(code.replace(/\|\|/g, ''))) return true;
  let flat = code;
  for (let prev = ''; prev !== flat; ) [prev, flat] = [flat, flat.replace(/\([^()]*\)/g, '()')];
  return /\bprintf?\b[^;{}\n]*>/.test(flat);
}

/**
 * Chương trình awk có chạy lệnh / đọc / ghi file. Từ khoá xét trên văn bản gốc (chặt hơn: `print "system("` cũng bị
 * từ chối): `system(`, `@load` / `@include`, gọi hàm gián tiếp `@f(` (gawk: `f = "system"; @f("id")`), và `ARGV` (gán
 * `ARGV[1] = "/c/…/.ssh/id_rsa"` làm awk đọc file đó như đối số).
 */
export function awkProgramRisky(prog: string): boolean {
  if (/\bsystem\s*\(|@\s*(load|include)\b|@\s*[A-Za-z_][\w:]*\s*\(|\bARGV\b/.test(prog)) return true;
  const { code, ambiguous } = awkLiterals(prog);
  return awkIoRisky(code) || (ambiguous && awkIoRisky(prog));
}

const AWK_VALUE = /^(-[Fv]|--field-separator|--assign)$/;

/** Lý do không phân tích được của một lệnh `awk`, hoặc `null`. */
export function awkRisk(raw: readonly string[]): string | null {
  const args = raw.map(literal);
  const progs: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    if (/^(-[fEil]|--(file|exec|include|load)(=|$))/.test(a)) return `awk ${a.slice(0, 9)}: chương trình trong file không kiểm được`;
    if (a === '--') {
      if (progs.length === 0) progs.push(args[i + 1] ?? '');
      break;
    }
    if (a === '-e' || a === '--source') progs.push(args[++i] ?? '');
    else if (a.startsWith('--source=')) progs.push(a.slice('--source='.length));
    else if (AWK_VALUE.test(a)) i++;
    else if (a.startsWith('-')) continue;
    else {
      if (progs.length === 0) progs.push(a);
      break;
    }
  }
  return progs.some(awkProgramRisky) ? 'chương trình awk chạy lệnh / đọc / ghi file (system, |, getline <, print >)' : null;
}

/** `open` của perl chỉ đọc: `open(F, '<', $f)` hoặc hai đối số với chuỗi không có `> | +` (`open F, "a.txt"`). */
const PERL_OPEN = /\bopen\s*\(?\s*(?:(?:my|our|local)\s+)?[$*]?[\w:]+\s*,\s*/g;
const PERL_READ_ONLY = /^(?:(['"])\s*<\s*\1\s*,|(['"])\s*<?[^'"<>|+]*\2\s*(?:[);]|$))/;

/**
 * Code inline của perl / ruby chạy lệnh hay ghi file theo cách `inlineWritesFiles` không thấy (review #211 lần 5):
 * `open F, ">…"`, `open(F, '>>', …)`, mở ống `open(F, "| cmd")`, `sysopen`, chạy lệnh (`system`, `exec`, backtick,
 * `qx`, `%x`, `IO.popen`), đổi file không cần ngoặc (`rename "a", "/c/x"`, `unlink`…). `open` mà chế độ là biến hay
 * không nhận ra → coi là ghi.
 */
export function perlRubyCodeRisky(interp: string, raw: string): boolean {
  if (!/^(perl|ruby)/.test(interp)) return false;
  const code = literal(raw);
  if (/\b(system|exec|fork|pipe|sysopen|popen|rename|unlink|link|symlink|mkdir|rmdir|chmod|chown|truncate|utime|FileUtils|Open3)\b|`|\bqx\s*\W|%x\s*\W/.test(code)) return true;
  if (/\bopen\s*\(?\s*['"]\s*\|/.test(code)) return true;
  for (const m of code.matchAll(/\bopen\b/g)) {
    PERL_OPEN.lastIndex = m.index;
    const h = PERL_OPEN.exec(code);
    if (h?.index !== m.index || !PERL_READ_ONLY.test(code.slice(PERL_OPEN.lastIndex))) return true;
  }
  return false;
}

/** Code inline có dấu hiệu đọc file / gọi process (JS, Python, PowerShell…). */
export function inlineReadsFiles(code: string): boolean {
  return /readFile|createReadStream|openSync|\bopen\s*\(|fs\.|require\(['"](node:)?fs|child_process|execSync|spawn|subprocess|os\.system|Path\(|pathlib|Get-Content|\[IO\.File\]/i.test(code);
}

/**
 * Code inline ghi file / đổi quyền: lõi chỉ chặn code inline đọc file ở `readScope: worktree`, còn đích ghi luôn phải
 * trong worktree nên code ghi file không phân tích được ở mọi chế độ.
 */
export function inlineWritesFiles(code: string): boolean {
  return /write(File|FileSync|_text|_bytes|lines|AllText|AllBytes|AllLines)?\s*\(|appendFile|createWriteStream|copyFile|rename(Sync)?\s*\(|unlink|rmSync|rmdir|mkdir|chmod|symlink|shutil\.|os\.(remove|replace|makedirs)|\bopen\s*\([^)]*,\s*['"]?[wax+]|Out-File|Set-Content|Add-Content|\[IO\.(File|Directory)\]::(Write|Append|Create|Copy|Move|Delete)|File\.(Write|Append|Create|Copy|Move|Delete)|fopen|file_put_contents|IO\.write|File\.open/i.test(code);
}

/** Code inline nhắc tới mục nhạy cảm built-in (dùng khi `readScope: unrestricted`). */
export function inlineMentionsSensitive(code: string): boolean {
  return /\.ssh|\.aws|\.azure|id_rsa|id_ed25519|\.env\b|credentials|\.npmrc|auth\.json|\.git-credentials/i.test(code);
}
