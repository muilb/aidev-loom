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

/**
 * Rút gọn chung cho mọi event có danh sách dài tuỳ theo repo (T-12-77): lấy lần lượt một mục của từng danh sách tới khi hết chỗ,
 * nên danh sách nào cũng có phần đầu của nó. Không cắt giữa một mục: danh sách dừng ở mục đầu tiên không vừa. `omitted` = tổng số mục
 * đã bỏ, vắng khi đủ. Không che khoá: nơi gọi che trước ({@link eventFiles}, `redactDeep`).
 */
export function fitEventLists<K extends string, L extends Record<K, readonly unknown[]>>(lists: L): L & { omitted?: number } {
  const names = Object.keys(lists) as K[];
  const kept = new Map<K, number>(names.map((k) => [k, 0]));
  let left = EVENT_FIELD_MAX_BYTES - jsonBytes(Object.fromEntries(names.map((k) => [k, []])));
  let open = names;
  while (open.length > 0) {
    open = open.filter((k) => {
      const n = kept.get(k) ?? 0;
      if (n >= lists[k].length) return false;
      const size = jsonBytes(lists[k][n]) + 1;
      if (size > left) return false;
      left -= size;
      kept.set(k, n + 1);
      return true;
    });
  }
  const omitted = names.reduce((sum, k) => sum + lists[k].length - (kept.get(k) ?? 0), 0);
  const out = Object.fromEntries(names.map((k) => [k, lists[k].slice(0, kept.get(k))])) as unknown as L;
  return omitted > 0 ? { ...out, omitted } : out;
}

/**
 * Tên file cho một event, đã che khoá: các tên đầu còn vừa. Một tên dài hơn cả trần thì cắt chính nó, để event vẫn có ít nhất một tên.
 * `before` = số file nơi gọi đã bỏ từ trước, tính vào `omitted`.
 */
export function eventFiles(raw: readonly string[], before = 0): { files: string[]; omitted?: number } {
  const files = raw.map((x) => redactSecrets(x));
  const fit = fitEventLists({ files }).files;
  const kept = fit.length > 0 || files.length === 0 ? fit : [eventText(files[0] ?? '')];
  const omitted = files.length - kept.length + before;
  return { files: kept, ...(omitted > 0 ? { omitted } : {}) };
}
