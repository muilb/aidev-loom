/**
 * Tên lệnh phải viết thẳng trong câu lệnh (T-06-52). Tên nằm trong biến, biến tự động, substitution hay glob thì không biết chắc
 * chương trình nào sẽ chạy (biến còn đổi được theo nhiều đường bộ dò không theo được), nên không phân tích được. Thư mục
 * đứng trước tên vẫn được là biến (`"$HOME/tool/x"`), xét như đường dẫn.
 */
import type { Dialect } from './lex.ts';
import { assignment, type ExpandArg, expandBraces, hasGlob, hasVarRef, mentionsPsAuto, segmentRegex } from './words.ts';

const IN_VAR = 'tên lệnh nằm trong biến: viết thẳng tên lệnh';
const TOOLS = ['git', 'git.exe', 'gh', 'gh.exe'];
const TOOL_PARTS = ['git-push', 'git-send-pack', 'git-credential', 'git-credential-manager', 'git-credential-manager.exe'];
const lastPart = (p: string): string => p.split(/[\\/]/).pop() ?? p;

/** Glob ở tên chương trình khớp được git / gh. */
export function toolGlob(prog: string): boolean {
  const base = lastPart(prog);
  if (!hasGlob(base) || /^\*+$/.test(base)) return false;
  const re = segmentRegex(base);
  return TOOLS.some((t) => re.test(t)) || (base.includes('-') && TOOL_PARTS.some((t) => re.test(t)));
}

/** Tên lệnh gọi bằng toán tử `&` / `.` của PowerShell. */
function calledRisk(prog: string): string | null {
  if (prog.startsWith('{')) return null;
  if (prog.includes('\u0000')) return 'tên lệnh là kết quả substitution';
  if (hasVarRef(lastPart(prog), 'powershell') || mentionsPsAuto(prog, 'powershell')) return IN_VAR;
  return hasGlob(prog) ? 'tên lệnh là glob' : null;
}

/** Lý do không biết chắc lệnh nào chạy, hoặc `null`. `called`: sau `&` / `.` của PowerShell. */
export function calleeRisk(prog: string, args: readonly string[], dialect: Dialect, called: boolean): string | null {
  if (dialect === 'powershell') {
    if (called) return calledRisk(prog);
    // `$x…` / `(…)` đầu câu mà không có `&` là biểu thức, không chạy lệnh.
    if (prog.startsWith('$')) return null;
  }
  if (prog.includes('\u0000')) return 'tên lệnh là kết quả substitution';
  if (hasVarRef(lastPart(prog), dialect)) return IN_VAR;
  if (dialect !== 'bash') return null;
  if (toolGlob(prog) || (/^\*+$/.test(prog) && (args.length === 0 || args[0] === 'push'))) return 'tên lệnh là glob';
  // `{git,push}` mở thành `git push`.
  const alts = prog.includes('{') ? (expandBraces(prog) ?? []) : [];
  return alts.length > 1 && alts.some((a) => TOOLS.includes(lastPart(a).toLowerCase())) ? 'tên lệnh là brace expansion' : null;
}

/** `. $x …` trong thân scriptblock / sau `=` (`&` thì lexer đã tách đoạn). */
export function dotCallRisk(words: readonly string[]): string | null {
  for (const [i, w] of words.entries()) {
    const start = i === 0 || /[{=(]$/.test(words[i - 1] ?? '');
    const m = (start ? /^\.(.*)$/s : /[{=(]\.(.*)$/s).exec(w) ?? /[{=(]\.(.*)$/s.exec(w);
    if (!m) continue;
    const target = m[1] || (words[i + 1] ?? '');
    if ((target.startsWith('$') || target.startsWith('\u0000')) && calledRisk(target)) return IN_VAR;
  }
  return null;
}

/** Từ bị bỏ trước tên lệnh (cờ, thời lượng của `timeout`…) mà biến mở ra có khoảng trắng: bash tách thành từ khác. */
export function splitsBeforeName(skipped: readonly string[], expand: ExpandArg): boolean {
  return skipped.some((a) => !assignment(a, 'bash') && (expand(a)?.some((v) => v !== a && /\s/.test(v)) ?? true));
}

export interface PsAssign {
  /** Biến bị gán (chữ hoa). */
  names: string[];
  rest: string[];
}

/** Phép gán PowerShell ngoài dạng `$x = <một giá trị>`: `$a.b = …`, `$x += …`, `$a, $b = …`, `[string]$x = …`, `$x=lệnh đối-số`. */
export function psAssign(words: readonly string[]): PsAssign | null {
  if (!/^(\$|\[[^\]]*\]+\$)/.test(words[0] ?? '')) return null;
  const k = words.findIndex((w) => /^([-+*/%]|\?\?)?=$/.test(w));
  const glued = /^([^='"\s]*?)(?:[-+*/%]|\?\?)?=(.*)$/s.exec(words[0] ?? '');
  if (!glued && k < 0) return null;
  const left = glued ? (glued[1] ?? '') : words.slice(0, k).join(' ');
  return {
    names: [...left.matchAll(/\$\{?(?:\w+:)?(\w+)/g)].map((m) => (m[1] ?? '').toUpperCase()),
    rest: glued ? [glued[2] ?? '', ...words.slice(1)].filter((x, i) => i > 0 || x !== '') : words.slice(k + 1),
  };
}
