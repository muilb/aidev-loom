// Che giá trị của đối số dòng lệnh mang bí mật (02 §5, INV-12): cờ có tên như bí mật (`--token abc`, `--api-key=abc`) và cờ
// `--header`. Giá trị ở đây có thể ngắn hay không giống khoá, nên chỉ nhận ra được nhờ tên cờ đứng trước. Cờ khác giữ nguyên.
import { hasFormat } from './redact-format.ts';
import { applySpans, redactIgnoringFormat } from './redact-spans.ts';
import { ASSIGNMENT_PATTERN, patternPass, REDACTED } from './redact.ts';

/** Danh sách tên của `tên=giá trị`, lấy từ chính mẫu đó để chỉ có một danh sách và bản giao diện không nặng thêm. */
const SECRET_NAMES = ASSIGNMENT_PATTERN.source.slice('((?:'.length, ASSIGNMENT_PATTERN.source.indexOf(')["'));

/** Tên chỉ dùng cho cờ, thêm vào các tên trên. Nhận cả khi dính liền chữ phía trước (`--dbPassphrase`); `-` có thể là `_` hay không có. */
const FLAG_NAMES = ['access-key', 'private-key', 'passphrase', 'credential', 'credentials', 'authorization', 'cookie'];
/** Tên ngắn, hay là đuôi của chữ khác (`--compass`, `--oauth`), nên phải đứng riêng sau `--` hoặc sau dấu nối (`--db-pass`). */
const SHORT_FLAG_NAMES = ['pass', 'pwd', 'pat', 'auth'];
/** Cờ hỏi hay hiện, chắc chắn không mang giá trị. Có dấu `=` thì vẫn là giá trị. `--use-…`, `--with-…` không có ở đây vì có công cụ dùng để truyền giá trị thật. */
const SWITCH_PREFIXES = ['show', 'ask'];

const anyOf = (names: readonly string[]): string => `(?:${names.join('|').replaceAll('-', '[-_]?')})`;
const SWITCH = `(?:no-|${anyOf(SWITCH_PREFIXES)}-[\\w-]+(?![\\w=-]))`;
/** `--token`, `--github-token`, `-password`; tên phải nằm cuối cờ nên `--max-tokens`, `--token-limit` không tính. */
const SECRET_FLAG = `--?(?!-|${SWITCH})(?:[\\w-]{0,64}?(?:${SECRET_NAMES}|${anyOf(FLAG_NAMES)})|(?:[\\w-]{0,64}?[-_])?${anyOf(SHORT_FLAG_NAMES)})`;
const HEADER_NAME = '[\\w-]{1,100}:\\s*';
/** `-H` là cờ header của curl (gộp được: `-sSH`) nhưng nơi khác dùng nghĩa khác, nên chỉ tính khi sau nó là `Tên:` mà không phải địa chỉ (`-H tcp://máy`, `-H máy:2375`). */
const SHORT_HEADER = '-[A-Za-z]{0,8}H';
const SURE_HEADER_NAME = '[\\w-]{1,100}:(?!//|\\d{1,5}(?![\\w.-]))\\s*';
const NEXT_FLAG = '(?!--|-[A-Za-z]\\b)';

/** Giá trị trong nháy, tới đúng dấu nháy đóng: nháy có nhiều dấu `\` hơn nháy mở là chữ bên trong. */
const quoted = (n: number): string => `(?:\\${n}\\\\{1,8}\\${n + 1}|(?!\\${n}\\${n + 1})[\\s\\S]){1,20000}`;
const BARE = '(?:\\\\(?!\\\\{0,4}["\'])|[^\\s"\\\\]){1,20000}';
const OPEN = '(\\\\{0,4})(["\'])';
/** Giữa cờ và giá trị: `=`, khoảng trắng; giá trị trong nháy còn có thể sau dấu phẩy của mảng JSON (`"--token","abc"`). */
const SEP = '(?:=|\\s+)';
const LIST_SEP = `(?:${SEP}|\\\\{0,4}["']\\s*,\\s*)`;
/** Chữ đứng trước khoá trong header. */
const SCHEME = '(?:(?:Bearer|Basic|Token)\\s+)?';

const mask = (_m: string, head = ''): string => `${head}${REDACTED}`;
/** `joined`: cờ viết liền với giá trị (`--token=`, `-H`). `name`: tên header, giữ lại khi che. */
const pass = (flag: string, joined: string, name: string, flags: string) => [
  // Cả đối số nằm trong nháy (`"--token=a b"`): giá trị tới hết nháy, kể cả khoảng trắng. Ở lượt cuối, chỗ đã che thì bỏ qua để không ăn dấu nháy đóng.
  `(${OPEN}${joined}${name})${quoted(2)}`,
  `((?<![\\w-])(?:${flag}${LIST_SEP}|${joined})${OPEN}${NEXT_FLAG}${name})${quoted(2)}`,
  `((?<![\\w-])(?:${flag}${SEP}|${joined})${NEXT_FLAG}(?!\\\\{0,4}["'])(?!${name}${SCHEME}\\[REDACTED\\])${name}${name && SCHEME})${BARE}`,
].map((re) => patternPass(new RegExp(re, flags), mask));
const ARG_PASSES = [
  ...pass(SECRET_FLAG, `${SECRET_FLAG}=`, '', 'gi'),
  ...pass('--header', '--header=', `(?:${HEADER_NAME})?`, 'gi'),
  ...pass(SHORT_HEADER, SHORT_HEADER, SURE_HEADER_NAME, 'g'),
];

/** Che đối số mang bí mật nằm trong chữ: dòng lệnh, hay mảng đối số đã ghi thành JSON. */
export function redactArgText(text: string): string {
  const apply = (s: string): string => ARG_PASSES.reduce((out, p) => applySpans(out, p(out)), s);
  // Cách xử lý ký tự định dạng như `redactSecrets`.
  return hasFormat(text) ? redactIgnoringFormat(apply(redactIgnoringFormat(text, ARG_PASSES)), ARG_PASSES) : apply(text);
}

const FLAG_ONLY = new RegExp(`^${SECRET_FLAG}$`, 'i');
const IS_FLAG = /^--|^-[A-Za-z]$/;
/** Cờ header và phần giữ lại của đối số đứng sau nó. */
const HEADERS = [
  { flag: /^--header$/i, name: new RegExp(`^(?:${HEADER_NAME})?`) },
  { flag: new RegExp(`^${SHORT_HEADER}$`), name: new RegExp(`^${SURE_HEADER_NAME}`) },
];

/** Che đối số mang bí mật trong danh sách đối số, gồm cả giá trị đứng riêng ngay sau cờ. Phần tử không phải chuỗi giữ nguyên. */
export function redactArgs<T>(args: readonly T[]): (T | string)[] {
  return args.map((arg, i) => {
    if (typeof arg !== 'string') return arg;
    const flag = args[i - 1];
    if (typeof flag === 'string' && arg !== '' && !IS_FLAG.test(arg)) {
      if (FLAG_ONLY.test(flag)) return REDACTED;
      const name = HEADERS.find((h) => h.flag.test(flag))?.name.exec(arg)?.[0];
      if (name !== undefined) return `${name}${REDACTED}`;
    }
    return redactJoined(arg);
  });
}

/** `--token=giá trị`, `-HTên: giá trị`: cả phần còn lại của đối số là giá trị, kể cả khoảng trắng và nháy. Đối số khác có thể chứa cả một dòng lệnh. */
const JOINED = [new RegExp(`^(${SECRET_FLAG}=|--header=(?:${HEADER_NAME})?)[\\s\\S]+$`, 'i'), new RegExp(`^(${SHORT_HEADER}${SURE_HEADER_NAME})[\\s\\S]+$`)];
const redactJoined = (arg: string): string => {
  const head = JOINED.map((re) => re.exec(arg)?.[1]).find((h) => h !== undefined);
  return head === undefined ? redactArgText(arg) : `${head}${REDACTED}`;
};
