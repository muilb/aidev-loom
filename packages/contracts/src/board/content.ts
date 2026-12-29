// Nội dung một thẻ mà người phụ trách nhận (F17 R10, R11): chuỗi để băm và yêu cầu đưa cho agent. Cả hai dựng từ cùng một
// `CardContent`, nên agent không thể nhận chữ nào nằm ngoài phần đã băm (INV-22).
import type { Card } from './card.ts';

/** Tiêu đề, thứ tự, người phụ trách và bình luận không nằm ở đây: đổi chúng không làm mất lần nhận (R11). */
export type CardContent = Pick<Card, 'request' | 'criteria' | 'workflow' | 'size' | 'rework'>;

/**
 * Chuỗi chuẩn để băm nội dung (R11). Bên gọi băm SHA-256 trên UTF-8. Lý do "Cần sửa" và PR kèm theo là một phần của yêu
 * cầu (R22), nên mỗi lần sửa phải nhận lại. Đổi dạng chuỗi thì tăng số ở đầu; mọi lần nhận cũ sẽ mất hiệu lực.
 */
export function cardHashInput(c: CardContent): string {
  return JSON.stringify(['aidev-card', 1, c.request, c.criteria, c.workflow, c.size, c.rework.map((r) => [r.reason, r.prUrl])]);
}

const list = (items: readonly string[]): string => items.map((s) => `- ${s}`).join('\n');

/**
 * Yêu cầu đưa cho agent theo mẫu cố định (R16), cũng là đúng chữ màn nhận hiện ra (R10b). Tiêu đề từng phần viết tiếng Anh như
 * prompt built-in. `fromBase`: lần sửa làm lại từ branch base, nên thêm link PR trước để agent biết phần đã làm (R23b).
 */
export function cardAgentRequest(c: CardContent, opts: { fromBase?: boolean } = {}): string {
  const parts = [c.request, `Done when:\n${list(c.criteria)}`];
  if (c.rework.length > 0) parts.push(`Changes requested in review, oldest first:\n${list(c.rework.map((r) => r.reason))}`);
  const lastPr = c.rework.at(-1)?.prUrl;
  if (opts.fromBase === true && lastPr !== undefined) parts.push(`Previous pull request, not included in this branch:\n${lastPr}`);
  return parts.join('\n\n');
}
