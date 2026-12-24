/**
 * Nhận ra trình thông dịch và nơi nó lấy lệnh / code (T-06-25): cờ (`bash -c`, `powershell -Command`, `cmd /c`,
 * `node -e`…), hay stdin (`… | sh`, `bash < s.sh`, `powershell -`, `pwsh -Command -`). Lệnh / code từ stdin không kiểm
 * được → không phân tích được (review #211 mục 6, 7).
 */
import type { Dialect } from './lex.ts';

/**
 * `short` = chữ cái cờ ngắn mang lệnh / code (nhận cả cờ gộp `-lc`, `-pe`, `-Bc`); `stuck` = cho phép code dính sau cờ
 * (`python -c"…"`, `cmd /c"…"`); `long` = cờ dài (`--eval`, `--eval=…`); `sub` = lệnh con (`deno eval`); `stdinFlag` =
 * cờ ngắn bắt đọc script từ stdin (`bash -s`).
 */
interface Interp {
  kind: 'shell' | 'code';
  dialect?: Dialect;
  short: string;
  stuck?: boolean;
  long?: string[];
  sub?: string;
  stdinFlag?: string;
}
const SH: Interp = { kind: 'shell', dialect: 'bash', short: 'c', stuck: true, stdinFlag: 's' };
const INTERP: Record<string, Interp> = {
  bash: SH, sh: SH, zsh: SH, dash: SH, ksh: SH, fish: { ...SH, stdinFlag: '' },
  node: { kind: 'code', short: 'ep', long: ['--eval', '--print'] },
  nodejs: { kind: 'code', short: 'ep', long: ['--eval', '--print'] },
  python: { kind: 'code', short: 'c', stuck: true },
  py: { kind: 'code', short: 'c', stuck: true },
  perl: { kind: 'code', short: 'eE', stuck: true },
  ruby: { kind: 'code', short: 'e', stuck: true },
  deno: { kind: 'code', short: '', sub: 'eval' },
  bun: { kind: 'code', short: 'e', long: ['--eval', '--print'] },
};
/** Tham số của powershell / pwsh nhận giá trị (để bỏ qua khi tìm đối số vị trí). */
const PS_VALUE_PARAMS = ['-executionpolicy', '-ep', '-windowstyle', '-workingdirectory', '-wd', '-configurationname', '-outputformat', '-inputformat', '-version', '-psconsolefile', '-settingsfile', '-custompipename'];

/** Tên gốc của trình thông dịch có phiên bản / hậu tố: `python3.12`, `node22`, `pwsh-preview`, `bash5.2` → tên gốc. */
export function interpBase(name: string): string {
  return /^([a-z]+?)(\d[\d.]*)?(-[a-z]+)?$/.exec(name)?.[1] ?? name;
}

/** Vị trí lệnh / code sau cờ: `{at}` = từ thứ `at`; `{code}` = code dính trong chính từ đó. */
type Found = { at: number } | { code: string; i: number } | null;

function findShort(words: readonly string[], it: Interp): Found {
  for (const [i, w] of words.entries()) {
    if (it.long) {
      const eq = it.long.find((l) => w.toLowerCase().startsWith(`${l}=`));
      if (eq) return { code: w.slice(eq.length + 1), i };
      if (it.long.includes(w.toLowerCase())) return { at: i + 1 };
    }
    if (it.sub !== undefined && w === it.sub) return { at: i + 1 };
    const m = /^-([A-Za-z]+)(.*)$/s.exec(w);
    if (!m || w.startsWith('--')) continue;
    const letters = m[1] ?? '';
    const k = [...letters].findIndex((c) => it.short.includes(c));
    if (k < 0) continue;
    const rest = letters.slice(k + 1) + (m[2] ?? '');
    // Cờ gộp toàn chữ (`-lc`, `-pe`, `-ce`) → lệnh ở từ kế; có ký tự khác chữ → code dính (`-c"print(…)"`).
    if (rest === '' || !it.stuck || /^[A-Za-z]+$/.test(rest)) return { at: i + 1 };
    return { code: rest, i };
  }
  return null;
}

/** powershell / pwsh: `-Command` (cả viết tắt) hoặc đối số vị trí đầu tiên → coi như `-Command`; `-File` → null. */
function findPowerShell(words: readonly string[]): Found {
  for (let i = 0; i < words.length; i++) {
    const x = (words[i] ?? '').toLowerCase();
    if (!x.startsWith('-')) return { at: i };
    if (x.length >= 2 && '-command'.startsWith(x)) return { at: i + 1 };
    if (x.length >= 2 && '-file'.startsWith(x)) return null;
    if (PS_VALUE_PARAMS.some((p) => p === x || (x.length >= 4 && p.startsWith(x)))) i++;
  }
  return null;
}

/** Git Bash đổi `//c` thành `/c` khi gọi chương trình Windows. */
function findCmd(words: readonly string[]): Found {
  for (const [i, w] of words.entries()) {
    const m = /^\/{1,2}([ck])(.*)$/is.exec(w);
    if (m) return m[2] ? { code: m[2], i } : { at: i + 1 };
  }
  return null;
}

/** `-EncodedCommand` / `-EncodedArguments` của powershell: mọi tiền tố, cả dạng `/enc`. */
function isEncodedFlag(x: string): boolean {
  const m = /^[-/](e[a-z]*)$/.exec(x);
  if (!m) return false;
  const f = m[1] ?? '';
  return f === 'ec' || f === 'ea' || 'encodedcommand'.startsWith(f) || 'encodedarguments'.startsWith(f);
}

export type InterpUse =
  | { kind: 'none' }
  | { kind: 'opaque'; reason: string }
  | { kind: 'shell'; dialect: Dialect; code: string }
  /** `skip`: chỉ số đối số chứa code (các đối số khác vẫn là đường dẫn: `perl -ne '…' file`). */
  | { kind: 'code'; code: string; skip: number };

/**
 * Không có cờ mang lệnh: trình thông dịch đọc lệnh từ stdin khi không có script (đối số vị trí), có `-` / `-s`, hay
 * `-File -`. Chỉ tính là nguy hiểm khi stdin có nội dung (đoạn sau `|`, redirect đọc, here-doc) hoặc ghi rõ `-`.
 */
function readsStdin(base: string, words: readonly string[], it: Interp | undefined, stdin: boolean): boolean {
  if (words.includes('-')) return true;
  const ps = base === 'powershell' || base === 'pwsh';
  if (ps) return stdin && !words.some((w) => w.length >= 2 && '-file'.startsWith(w.toLowerCase()));
  if (base === 'cmd') return stdin;
  const first = words.findIndex((w) => !w.startsWith('-'));
  const flag = it?.stdinFlag;
  const sFlag = !!flag && words.slice(0, first < 0 ? undefined : first).some((w) => /^-[A-Za-z]+$/.test(w) && w.includes(flag));
  return sFlag || (stdin && first < 0);
}

/** `name` đã là tên chương trình viết thường; `stdin` = đoạn có nội dung ở stdin. */
export function interpUse(name: string, words: readonly string[], stdin: boolean): InterpUse {
  const base = interpBase(name);
  const ps = base === 'powershell' || base === 'pwsh';
  const it = INTERP[base];
  if (!ps && base !== 'cmd' && !it) return { kind: 'none' };
  if (ps && words.some((x) => isEncodedFlag(x.toLowerCase()))) return { kind: 'opaque', reason: `${name} -EncodedCommand` };
  const found = ps ? findPowerShell(words) : base === 'cmd' ? findCmd(words) : it ? findShort(words, it) : null;
  if (!found || ('at' in found && words[found.at] === '-')) {
    return readsStdin(base, words, it, stdin) ? { kind: 'opaque', reason: `${name} đọc lệnh / code từ stdin` } : { kind: 'none' };
  }
  const shell = ps || base === 'cmd' || it?.kind === 'shell';
  const code = 'code' in found ? found.code : shell ? words.slice(found.at).join(' ') : (words[found.at] ?? '');
  // Lệnh / code là kết quả của substitution (`bash -c "$(curl …)"`): nội dung không biết trước.
  if (code.includes('\u0000')) return { kind: 'opaque', reason: `${name}: lệnh / code là kết quả substitution` };
  if (shell) return { kind: 'shell', dialect: ps ? 'powershell' : base === 'cmd' ? 'cmd' : (it?.dialect ?? 'bash'), code };
  return { kind: 'code', code, skip: 'code' in found ? found.i : found.at };
}
