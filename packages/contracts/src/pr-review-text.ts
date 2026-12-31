// Chữ người dùng → chữ sẽ gửi trong một bản đăng lên PR (F10 R21, AC-10-62). Hàm thuần, đổi hai lần cho cùng kết quả; `pr-review-post.ts` ghép
// thành bản review.
import { codeSpan } from './code-span.ts';
import { shortenLocalPaths } from './local-path.ts';
import { redactSecrets } from './redact.ts';

/** Ký tự ẩn (WORD JOINER) chèn giữa `@` và tên, và giữa `/` và từ ở đầu dòng. */
export const MENTION_BREAK = '\u2060';

/** Chữ người dùng có dạng dòng mã thì làm mất hiệu lực, để phần chung chỉ có đúng một dòng mã. */
const disarmMarkers = (text: string): string => text.replace(/(<!--\s*aidev-review)\s*:/g, '$1 :');
/** Bước chung của mọi chữ trong bản đăng: che khoá, rút gọn đường dẫn trên máy, rồi làm mất hiệu lực dòng mã. */
const cleanText = (text: string): string => disarmMarkers(shortenLocalPaths(redactSecrets(text)));

/** Các cách viết `@`: viết thẳng hoặc bằng mã ký tự. */
const AT = String.raw`@|&#0*64(?:;|(?![0-9;]))|&#[xX]0*40(?:;|(?![0-9a-fA-F;]))|&commat;`;
/** Phần tên của email hay của `goi@18`: một dãy chữ không dấu đứng liền trước `@`. Chỗ này giữ nguyên. */
const NOT_LOCAL_PART = String.raw`(?<!(?<![A-Za-z0-9._%+&#-])[A-Za-z0-9._%+-]*[A-Za-z0-9])`;
/** Tên viết liền nhau (`@a@b`) lấy cả chuỗi để bọc chung một cặp dấu mã. */
const MENTION = new RegExp(`${NOT_LOCAL_PART}(?:${AT})([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:/[A-Za-z0-9][A-Za-z0-9._-]*)?(?:(?:${AT})[A-Za-z0-9][A-Za-z0-9-]*)*)`, 'g');
const MENTION_AT = new RegExp(`${NOT_LOCAL_PART}(${AT})(?=[A-Za-z0-9&<])`, 'g');
/** Chèn ở mọi chỗ, kể cả trong mã và trong dấu mã vừa bọc: kết quả không phụ thuộc hàm này đoán đúng đâu là mã. */
const breakMentions = (text: string): string => text.replace(MENTION_AT, `$1${MENTION_BREAK}`);

/** Địa chỉ web: máy chủ, rồi phần sau nó, có thể vắng: bắt buộc phải có thì chuỗi `www.` lặp bị dò lại từ từng chỗ. */
const URL_PARTS = /((?:https?:\/\/|\bwww\.)[^\s/?#<>"'`|)]+)([/?#][^\s<>"'`|)]*)?/gi;
/** `@` trong địa chỉ (`/@types/node`) viết thành `%40`: link vẫn mở đúng trang, không cần ký tự ẩn. */
const encodeUrlAt = (text: string): string => text.replace(URL_PARTS, (_all, host: string, rest = '') => host + rest.replace(MENTION_AT, '%40'));

/** Đầu dòng, đầu ô bảng, sau `<br>` hay chú thích HTML; rồi tới các dấu định dạng (danh sách, trích dẫn, tiêu đề, chữ đậm, thẻ HTML). */
const LINE_LEAD = String.raw`(?:^|\||-->|<br\b[^<>\n]{0,100}>)(?:[^\S\r\n]|[>*+#_~|\\-]|\d{1,9}[.)]|\[[ xX]\]|<[^<>\n]{1,200}>){0,40}`;
/** `/từ` đứng một mình. Đường dẫn (`/src/a.ts`, `/a.ts`) không tính. */
const SLASH_WORD = new RegExp(String.raw`(${LINE_LEAD}/)(?=[A-Za-z][\w-]*(?![\w/-]|\.\w))`, 'gim');
const breakSlashWords = (text: string): string => text.replace(SLASH_WORD, `$1${MENTION_BREAK}`);

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
/** Đoạn mã trong dòng: hai dãy dấu mã dài bằng nhau. Chỉ tìm trong một đoạn văn, vì đoạn mã không kéo dài qua dòng trống. */
const CODE = /(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g;

/** Dãy dấu mã lẻ dài hơn mức này thì không bọc `@tên`: dấu bọc phải dài hơn dãy đó và lặp ở mỗi tên, bản đăng phình tới hàng trăm triệu ký tự. */
const MAX_STRAY = 20;

/** Một đoạn văn ngoài khối mã: bọc `@tên` bằng dãy dấu mã dài hơn mọi dấu mã lẻ trong đoạn, để dấu lẻ không ghép được với dấu vừa thêm. */
function quoteParagraph(text: string): string {
  const spans = [...text.matchAll(CODE)];
  const plain: string[] = [];
  let from = 0;
  for (const span of spans) {
    plain.push(text.slice(from, span.index));
    from = span.index + span[0].length;
  }
  plain.push(text.slice(from));
  const stray = Math.max(0, ...plain.flatMap((part) => [...part.matchAll(/`+/g)].map((run) => run[0].length)));
  const tick = stray > MAX_STRAY ? '' : '`'.repeat(stray + 1);
  return plain.map((part, i) => part.replace(MENTION, `${tick}@$1${tick}`) + (spans[i]?.[0] ?? '')).join('');
}

/**
 * Không để GitHub nhắc ai (R21, AC-10-62). `@tên` ở chữ thường được đặt trong dấu mã; mọi `@tên`, trong hay ngoài mã, được tách bằng
 * {@link MENTION_BREAK}. Email không bị đụng; trong địa chỉ web thì `@` thành `%40`. Bản xem trước hiện đúng chữ đã đổi này.
 */
export function quoteMentions(text: string): string {
  const out: string[] = [];
  let paragraph: string[] = [];
  let fence: string | null = null;
  const flush = () => {
    if (paragraph.length > 0) out.push(quoteParagraph(paragraph.join('\n')));
    paragraph = [];
  };
  for (const line of encodeUrlAt(text).split('\n')) {
    const mark = FENCE.exec(line)?.[1];
    if (fence !== null) {
      out.push(line);
      if (mark?.startsWith(fence) && line.trim() === mark) fence = null;
    } else if (mark !== undefined) {
      flush();
      out.push(line);
      fence = mark;
    } else if (line.trim() === '') {
      flush();
      out.push(line);
    } else {
      paragraph.push(line);
    }
  }
  flush();
  return breakMentions(out.join('\n'));
}

/** Chữ này có bị đổi khi gửi không, tính như ở trong khối mã. */
const changesInCode = (code: string): boolean => breakSlashWords(breakMentions(encodeUrlAt(cleanText(code)))) !== code;

const SUGGESTION = /^((?:[\s>*+-]|\d{1,9}[.)])*(`{3,}|~{3,}))[^\S\n]*suggestion\b[^]*$/i;
const FENCE_END = /^([\s>]*)(`{3,}|~{3,})\s*$/;
/**
 * Khối `suggestion` mà chữ bên trong sẽ bị đổi (ký tự ẩn, chữ che, đường dẫn rút gọn) thì thành khối mã thường: người nhận bấm nhận đề xuất là chữ
 * trong khối vào thẳng code của họ. Không thấy dòng đóng thì tính tới hết.
 */
function plainSuggestions(text: string): string {
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const [, open, fence] = SUGGESTION.exec(lines[i] ?? '') ?? [];
    if (open === undefined || fence === undefined) continue;
    const length = lines.slice(i + 1).findIndex((line) => {
      const [, indent, mark] = FENCE_END.exec(line) ?? [];
      return indent !== undefined && mark?.startsWith(fence) === true && indent.length <= open.length - fence.length + 3;
    });
    const end = length === -1 ? lines.length : i + 1 + length;
    if (changesInCode(lines.slice(i + 1, end).join('\n'))) lines[i] = open;
    i = end;
  }
  return lines.join('\n');
}

/** Chữ người dùng gõ → chữ sẽ gửi: làm sạch trước, rồi mới bọc `@tên`. */
export const prReviewText = (text: string): string => breakSlashWords(quoteMentions(cleanText(plainSuggestions(text)))).trim();

/** Nhãn `file:dòng`, luôn nằm trên một dòng và trong một đoạn mã. */
export function prReviewLabel(file: string, line: number | null): string {
  const name = breakMentions(cleanText(file.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ')));
  return codeSpan(line === null ? name : `${name}:${line}`);
}
