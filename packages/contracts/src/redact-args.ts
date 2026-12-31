// Che giá trị của đối số dòng lệnh mang bí mật (02 §5, INV-12): cờ có tên như bí mật (`--token abc`, `--api-key=abc`) và cờ
// `--header`. Giá trị ở đây có thể ngắn hay không giống khoá, nên chỉ nhận ra được nhờ tên cờ đứng trước. Cờ khác giữ nguyên.
import { hasFormat } from './redact-format.ts';
import { applySpans, redactIgnoringFormat } from './redact-spans.ts';
import { ASSIGNMENT_PATTERN, patternPass, REDACTED } from './redact.ts';

/** Danh sách tên của `tên=giá trị`, lấy từ chính mẫu đó để chỉ có một danh sách và bản giao diện không nặng thêm. */
const SECRET_NAMES = ASSIGNMENT_PATTERN.source.slice('((?:'.length, ASSIGNMENT_PATTERN.source.indexOf(')["'));

/** `--token`, `--github-token`, `-password`; tên phải nằm cuối cờ nên `--max-tokens`, `--token-limit` không tính. `--no-token` là cờ tắt. */
const SECRET_FLAG = `--?(?!-|no-)[\\w-]{0,64}?(?:${SECRET_NAMES}|credentials?|authorization|cookie)`;
/** `-H` là cờ header của curl nhưng nơi khác dùng nghĩa khác (`docker -H máy`), nên chỉ tính khi sau nó là `Tên: `. */
const HEADER_FLAG = '(?:--header|-H(?=\\W+[\\w-]+:\\s))';
const NEXT_FLAG = '(?!--|-[A-Za-z]\\b)';

/** Giá trị trong nháy, tới đúng dấu nháy đóng: nháy có nhiều dấu `\` hơn nháy mở là chữ bên trong. */
const quoted = (n: number): string => `(?:\\${n}\\\\{1,8}\\${n + 1}|(?!\\${n}\\${n + 1})[\\s\\S]){1,20000}`;
const BARE = '(?:\\\\(?!\\\\{0,4}["\'])|[^\\s"\\\\]){1,20000}';
const OPEN = '(\\\\{0,4})(["\'])';
/** Giữa cờ và giá trị: `=`, khoảng trắng, hay dấu phẩy của mảng JSON (`"--token","abc"`). */
const SEP = '(?:=|\\s+|\\\\{0,4}["\']\\s*,\\s*)';
const HEADER_NAME = '[\\w-]{1,100}:\\s*';

const mask = (_m: string, head = ''): string => `${head}${REDACTED}`;
const pass = (flag: string, name: string, flags: string) => [
  patternPass(new RegExp(`((?<![\\w-])${flag}${SEP}${OPEN}${NEXT_FLAG}${name})${quoted(2)}`, flags), mask),
  patternPass(new RegExp(`((?<![\\w-])${flag}(?:=|\\s+)${NEXT_FLAG}(?!\\\\{0,4}["'])${name}${name && '(?:(?:Bearer|Basic|Token)\\s+)?'})${BARE}`, flags), mask),
];
const ARG_PASSES = [...pass(SECRET_FLAG, '', 'gi'), ...pass(HEADER_FLAG, `(?:${HEADER_NAME})?`, 'g')];

/** Che đối số mang bí mật nằm trong chữ: dòng lệnh, hay mảng đối số đã ghi thành JSON. */
export function redactArgText(text: string): string {
  const apply = (s: string): string => ARG_PASSES.reduce((out, p) => applySpans(out, p(out)), s);
  // Cách xử lý ký tự định dạng như `redactSecrets`.
  return hasFormat(text) ? redactIgnoringFormat(apply(redactIgnoringFormat(text, ARG_PASSES)), ARG_PASSES) : apply(text);
}

const FLAG_ONLY = new RegExp(`^${SECRET_FLAG}$`, 'i');
const IS_FLAG = /^--|^-[A-Za-z]$/;

/** Che đối số mang bí mật trong danh sách đối số, gồm cả giá trị đứng riêng ngay sau cờ. Phần tử không phải chuỗi giữ nguyên. */
export function redactArgs<T>(args: readonly T[]): (T | string)[] {
  return args.map((arg, i) => {
    if (typeof arg !== 'string') return arg;
    const flag = args[i - 1];
    if (typeof flag === 'string' && arg !== '' && !IS_FLAG.test(arg)) {
      if (FLAG_ONLY.test(flag)) return REDACTED;
      const header = /^([\w-]{1,100}:\s*)[^]+$/.exec(arg);
      if (flag === '--header' || (flag === '-H' && header && /\s$/.test(header[1] ?? ''))) return `${header?.[1] ?? ''}${REDACTED}`;
    }
    return redactJoined(arg);
  });
}

/** `--token=giá trị`: cả phần còn lại của đối số là giá trị, kể cả khoảng trắng và nháy. Đối số khác có thể chứa cả một dòng lệnh. */
const JOINED = new RegExp(`^(${SECRET_FLAG}=|--header=(?:${HEADER_NAME})?)[\\s\\S]+$`, 'i');
const redactJoined = (arg: string): string => {
  const head = JOINED.exec(arg)?.[1];
  return head === undefined ? redactArgText(arg) : `${head}${REDACTED}`;
};
