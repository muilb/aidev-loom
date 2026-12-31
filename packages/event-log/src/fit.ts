// Rút gọn trường dài trước khi ghi event: payload ≤ 8 KB (F13 R2), vượt thì `encodeEvent` ném lỗi và cả transaction bị bỏ. Nội
// dung đủ phải có chỗ lưu khác (cột `approvals.comment`, `findings.resolution_note`, `step_runs.output_json`).
// Che khoá trước rồi mới cắt (INV-12): cắt trước thì nửa khoá còn lại không khớp mẫu.
import { EVENT_PAYLOAD_MAX_BYTES, redactSecrets } from '@aidev/contracts';

/** Phần payload cho một trường dài; chừa 1 KB cho id, sha và các trường ngắn còn lại. */
export const EVENT_FIELD_MAX_BYTES = EVENT_PAYLOAD_MAX_BYTES - 1024;
/** Đuôi của văn bản bị cắt. */
export const EVENT_TEXT_CUT = '… [đã cắt]';

/** Số byte trong `payload_json`: UTF-8 sau khi JSON thêm dấu `\\` (xuống dòng, nháy, ký tự điều khiển). */
const jsonBytes = (v: unknown): number => Buffer.byteLength(JSON.stringify(v), 'utf8');

/** Văn bản đã che khoá, vừa một trường của event: đủ chỗ → giữ nguyên; dài hơn → phần đầu + {@link EVENT_TEXT_CUT}, không cắt đôi ký tự. */
export function eventText(raw: string): string {
  const text = redactSecrets(raw);
  if (jsonBytes(text) <= EVENT_FIELD_MAX_BYTES) return text;
  let left = EVENT_FIELD_MAX_BYTES - jsonBytes(EVENT_TEXT_CUT);
  let end = 0;
  for (const ch of text) {
    left -= jsonBytes(ch) - 2;
    if (left < 0) break;
    end += ch.length;
  }
  return text.slice(0, end) + EVENT_TEXT_CUT;
}

/** Các mục đầu của danh sách, đã che khoá, vừa một trường của event (dấu phẩy và ngoặc tính cả); luôn giữ ít nhất mục đầu nếu có. */
export function eventList(raw: readonly string[]): string[] {
  const items = raw.map((x) => redactSecrets(x));
  let left = EVENT_FIELD_MAX_BYTES - 2;
  const n = items.findIndex((x) => (left -= jsonBytes(x) + 1) < 0);
  return n < 0 ? [...items] : n === 0 ? [eventText(items[0] ?? '')] : items.slice(0, n);
}
