// Chữ dở của câu trả lời (02 §5 "Chữ dở", §11; F03 R4c): chỉ để hiển thị, không ghi transcript / `events` / DB.
// Engine đẩy phần đã che và đã ổn định (`redactStablePrefix`) dưới dạng bản vá {from, text}; UI ghép lại bằng
// `applyPartialTextPatch`. Hàm thuần, engine và UI dùng chung.

/** Trần của chữ dở (02 §11). */
export const PARTIAL_TEXT_LIMITS = {
  /** Engine gom chữ dở của một session, đẩy tối đa một lần mỗi khoảng này (≤ 10 lần/s, NFR-03). */
  flushMs: 100,
  /** Độ dài tối đa (UTF-16) của chữ dở một khối; quá → engine ngừng đẩy thêm, chờ bản đầy đủ. */
  maxChars: 100_000,
} as const;

/** Lý do engine đóng chữ dở của một khối (topic `session:<id>`, event `text_partial_end`). */
export const PARTIAL_TEXT_END_REASONS = [
  /** Provider đã phát event tiếp theo của lượt (bản `text` đầy đủ, tool call…): bỏ chữ dở, transcript thay thế. */
  'final',
  /** Provider bỏ phần đang viết (SDK thử lại lời gọi model): bỏ chữ dở, không báo gì. */
  'discarded',
  /** Lượt bị dừng (Dừng lượt, huỷ, budget, timeout): giữ phần đã hiện, đánh dấu "bị ngắt, không được lưu". */
  'stopped',
  /** Lượt lỗi giữa chừng: giữ phần đã hiện, đánh dấu như `stopped`. */
  'failed',
] as const;
export type PartialTextEndReason = (typeof PARTIAL_TEXT_END_REASONS)[number];

/** Bản vá của chữ dở đã che: giữ `[0, from)` của bản đang hiện rồi nối `text`. */
export interface PartialTextPatch {
  from: number;
  text: string;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

/**
 * Bản vá đưa `prev` thành `next` (cả hai đã che); `null` khi không đổi. Thường `next` nối dài `prev`; khi phần che gộp
 * lại (khoá riêng vừa có dòng END) thì vá từ chỗ khác nhau đầu tiên, không cắt giữa cặp surrogate.
 */
export function partialTextPatch(prev: string, next: string): PartialTextPatch | null {
  if (prev === next) return null;
  let from = 0;
  const max = Math.min(prev.length, next.length);
  while (from < max && prev.charCodeAt(from) === next.charCodeAt(from)) from++;
  if (from > 0 && isHighSurrogate(next.charCodeAt(from - 1))) from--;
  return { from, text: next.slice(from) };
}

/** Ghép bản vá vào chữ đang hiện. `from` vượt độ dài hiện có (mất một bản vá) → `null`: UI chờ bản đầy đủ. */
export function applyPartialTextPatch(shown: string, patch: PartialTextPatch): string | null {
  if (patch.from > shown.length) return null;
  return shown.slice(0, patch.from) + patch.text;
}

/**
 * Bản vá số `seq` so với chữ đang hiện đã gộp tới bản `shownSeq` của cùng khối (0 = chưa có gì; bản hiện tại từ
 * `session.transcript` mang `seq` của nó, F03 R4d): `apply` = bản kế tiếp, ghép; `stale` = đã nằm trong chữ đang hiện
 * (bản vá đẩy trước lúc đọc bản hiện tại mà tới sau), bỏ qua; `gap` = thiếu bản giữa, bỏ chữ dở và chờ bản đầy đủ.
 */
export function partialPatchOrder(shownSeq: number, seq: number): 'apply' | 'stale' | 'gap' {
  if (seq <= shownSeq) return 'stale';
  return seq === shownSeq + 1 ? 'apply' : 'gap';
}
