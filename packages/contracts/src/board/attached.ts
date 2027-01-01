// Tin chat có phần kèm do app viết (F04 R11, F17 R43, R49): câu người dùng gõ, dòng ngăn, rồi phần kèm. Dùng chung cho "Soạn thẻ" và "Nhờ AI
// gợi ý". Màn chat gọi khi gửi và khi hiện lại.
import { redactSecrets } from '../redact.ts';
import { MAX_REQUEST_CHARS } from '../workflow.ts';

/** Phần kèm của nút nào: "Soạn thẻ" (R43), "Nhờ AI gợi ý" (R49) "Soạn workflow" (F04 R12) hay nhờ AI đọc kit (F05 R14). Thêm loại mới thì thêm vào đây; màn chat thiếu nhãn cho loại nào thì kiểm kiểu báo. */
export const ATTACHED_KINDS = ['draft-cards', 'sprint-suggestion', 'workflow-draft', 'workflow-kit'] as const;
export type AttachedKind = (typeof ATTACHED_KINDS)[number];

/**
 * Dòng ngăn câu người dùng với phần app gửi kèm. Hai số là độ dài của câu người dùng và của phần kèm, tính bằng đơn vị UTF-16: chữ người dùng
 * dán có sẵn dấu này thì số không khớp, nên cả tin vẫn chỉ là chữ (AC-04-17).
 */
export const attachDivider = (kind: AttachedKind, userLength: number, attachmentLength: number): string => `<!-- aidev:${kind}/1 ${userLength} ${attachmentLength} -->`;

export interface AttachedMessage {
  text: string;
  /** Số ký tự người dùng còn gõ thêm được; âm = quá trần, không gửi được. */
  left: number;
}

/** Che chuỗi giống khoá. Chữ hết ở `password:` thì thêm dấu chấm, để lần che sau (lúc lưu lịch sử) không nuốt sang dòng dưới (INV-12). */
export function redactPart(s: string): string {
  const out = redactSecrets(s);
  const next = `${out}\nxxxxxxxx`;
  return redactSecrets(next) === next ? out : `${out} .`;
}

/** Một dòng trong khung dữ liệu: chữ người khác viết không xuống dòng và không đóng được khung. */
export const dataLine = (s: string): string =>
  redactPart(s.replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, ' ').trim()).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Đổi ngược phần thoát ký tự của `dataLine`. */
const fromDataLine = (s: string): string => s.replace(/&(amp|lt|gt);/g, (_, k: 'amp' | 'lt' | 'gt') => ({ amp: '&', lt: '<', gt: '>' })[k]);

/**
 * Tên có trong `known` mà AI muốn nói: đúng nguyên văn trước, vì tên thật có thể chứa sẵn `&amp;`; không có thì mới coi là chép từ dòng app đã
 * viết bằng `dataLine` (`a&amp;b.md` là `a&b.md`). Không khớp cách nào → trả nguyên chữ AI viết.
 */
export function knownName(name: string, known: ReadonlySet<string>): string {
  const plain = fromDataLine(name);
  return !known.has(name) && known.has(plain) ? plain : name;
}

/** Các tên cần tìm khi `names` không có thật: cùng tên đó, đã đổi ngược phần thoát ký tự. */
export const unescapedNames = (names: readonly string[]): string[] => names.map(fromDataLine).filter((plain, i) => plain !== names[i]);

/** Khung có các dòng đầu tiên còn vừa `room` ký tự; thiếu thì nói rõ với agent là thiếu bao nhiêu. */
export function dataList(source: string, lines: readonly string[], room: number): string {
  const wrap = (body: readonly string[], left: number): string =>
    [`<data source="${source}">`, ...body, '</data>', ...(left > 0 ? [`(${left} more not shown)`] : [])].join('\n');
  let kept = lines.length;
  let size = wrap(lines, 0).length;
  const note = wrap([], lines.length).length - wrap([], 0).length;
  while (kept > 0 && size + (kept < lines.length ? note : 0) > room) size -= (lines[--kept]?.length ?? 0) + 1;
  return wrap(lines.slice(0, kept), lines.length - kept);
}

const GAP = '\n\n';

/**
 * Ghép tin sẽ gửi. Chuỗi giống khoá được che trước, vì lịch sử chỉ giữ bản đã che (INV-12) mà dòng ngăn mang độ dài của từng phần. Cắt khoảng
 * trắng hai đầu như lệnh gửi tin.
 */
export function attachTo(kind: AttachedKind, typed: string, extra: string): AttachedMessage {
  const own = redactPart(typed.trim());
  const text = `${own}${own === '' ? '' : GAP}${attachDivider(kind, own.length, extra.length)}\n${extra}`;
  // Tính dòng ngăn ở độ dài lớn nhất, để gõ thêm đúng số này thì vẫn vừa trần.
  const around = GAP.length + attachDivider(kind, MAX_REQUEST_CHARS, extra.length).length + 1 + extra.length;
  return { text, left: MAX_REQUEST_CHARS - around - own.length };
}

const DIVIDER = new RegExp(`<!-- aidev:(${ATTACHED_KINDS.join('|')})/1 (\\d{1,5}) (\\d{1,5}) -->\\n`, 'g');

/** Tách tin của người dùng đọc từ lịch sử; `null` = tin thường, hiện nguyên chữ. `kind` cho biết câu trả lời phải đọc theo khuôn nào. */
export function splitDraftMessage(message: string): { kind: AttachedKind; text: string; attachment: string } | null {
  for (const m of message.matchAll(DIVIDER)) {
    const own = Number(m[2]);
    const start = m.index + m[0].length;
    if (m.index !== (own === 0 ? 0 : own + GAP.length) || message.length - start !== Number(m[3])) continue;
    return { kind: m[1] as AttachedKind, text: message.slice(0, own), attachment: message.slice(start) };
  }
  return null;
}

/**
 * Chữ gửi bằng nút "Gửi" thường. Người dùng dán nguyên một tin có phần kèm cũ thì thêm một dấu cách vào dòng ngăn, để tin vẫn hiện trọn dạng chữ
 * và câu trả lời không thành thẻ nháp hay gợi ý (AC-04-17). Mọi chữ khác giữ nguyên.
 */
export function plainMessage(text: string): string {
  return splitDraftMessage(text.trim()) === null ? text : text.replace(DIVIDER, (d) => d.replace(' -->', '  -->'));
}
