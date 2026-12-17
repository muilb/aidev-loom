/**
 * Script của `sed` / `awk` có thể chạy lệnh, đọc và ghi file mà bộ dò không thấy trong đối số (review #211 lần 4) —
 * cùng loại với `InvokeScript` của PowerShell. Phát hiện → không phân tích được (lõi deny); script chỉ lọc / thay thì
 * vẫn cho (`sed -n '1,20p'`, `sed -i 's/a/b/' f`, `awk '{print $1}'`).
 *  - `sed`: lệnh `e` (chạy shell), `r` / `R` (đọc file), `w` / `W` (ghi file), cờ `e` / `w` của `s///`; script trong
 *    file (`-f`) không đọc được. `--sandbox` (GNU) cấm chính các lệnh này → cho.
 *  - `awk` / `gawk`: `system(`, ống `|` (`print | "sh"`, `"cmd" | getline`), `getline < file`, `print > file`,
 *    `@load` / `@include`; chương trình trong file (`-f`, `-E`, `-i`, `-l`) không đọc được.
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

/** Chương trình awk có chạy lệnh / đọc / ghi file. */
export function awkProgramRisky(prog: string): boolean {
  const noStr = prog.replace(/"(?:\\.|[^"\\\n])*"/g, '""');
  if (/\bsystem\s*\(|@(load|include)\b/.test(noStr)) return true;
  if (/\bgetline\b[^;{}\n]*</.test(noStr)) return true;
  // Regex literal ở vị trí toán hạng (`/a|b/`, `$1 ~ /x>y/`) không phải ống / redirect.
  const noRe = noStr.replace(/(^|[(,~!{;&|\n]\s*)\/(?:\\.|[^/\\\n])*\//g, '$1//');
  if (/\|/.test(noRe.replace(/\|\|/g, ''))) return true;
  let flat = noRe;
  for (let prev = ''; prev !== flat; ) [prev, flat] = [flat, flat.replace(/\([^()]*\)/g, '()')];
  return /\bprintf?\b[^;{}\n]*>/.test(flat);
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
