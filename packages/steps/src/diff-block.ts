// Diff đưa vào prompt, dùng chung cho bước `review` (F07 R1) và `changes` của bước `agent` (F06 R19).

/** Nội dung diff kèm cờ đã cắt, như cổng `ctx.review.diff` trả. */
export interface DiffText {
  text: string;
  truncated: boolean;
}

/** Hàng rào dài hơn mọi dãy dấu ` trong nội dung, nên diff không tự đóng khối được. */
export function fencedDiff(text: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}diff\n${text}\n${fence}`;
}
