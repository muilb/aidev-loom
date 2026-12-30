// Phần cuối stderr của lệnh tạo PR, để hiện (F10 §5, INV-12). Dùng lúc lưu và cả lúc đọc ra: bản đã lưu từ trước được che theo luật hiện tại.
import { PR_CONTENT_LIMITS, redactSecrets } from '@aidev/contracts';

/** Che như nội dung PR rồi mới cắt, vì che có thể làm chữ dài ra; không cắt giữa một chữ. */
export function shownStderr(text: string): string {
  const bytes = Buffer.from(redactSecrets(text));
  let at = Math.max(0, bytes.length - PR_CONTENT_LIMITS.stderrTail);
  while (((bytes[at] ?? 0) & 0xc0) === 0x80) at += 1;
  return bytes.subarray(at).toString();
}
