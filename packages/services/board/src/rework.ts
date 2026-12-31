// Lần sửa sau review (F17 R23, R23b): tìm session trước trên máy này để session mới tách ra từ commit cuối của nó.
import type { Card } from '@aidev/contracts';
import { sessionsWithPr } from '@aidev/kernel';
import type { BoardServices } from './ports.ts';

/**
 * Session đã làm ra PR bị yêu cầu sửa. `null` = làm lại từ branch base: máy này chưa làm thẻ, hoặc PR gần nhất do máy khác làm, nên
 * tách từ session cũ hơn ở đây sẽ mất phần của máy kia.
 */
export function previousSession(db: BoardServices['db'], card: Card): string | null {
  const last = card.rework.at(-1)?.prUrl;
  if (last === undefined) return null;
  // Session hỏng trước bước tạo PR không phải lần làm được review.
  const worked = db.prepare('SELECT session_id AS id FROM board_link WHERE card_id = ? AND session_id IS NOT NULL').all<{ id: string }>(card.id);
  const made = sessionsWithPr(db, worked.map((r) => r.id));
  // `prUrl` null: máy không tự tạo được PR (không có `gh`), người dùng đã dán link nên không so được. Chỉ tin khi máy này làm đủ
  // số lần đã review; thiếu là có lần do máy khác làm.
  const pasted = made.length >= card.rework.length ? made.find((m) => m.prUrl === null) : undefined;
  return (made.find((m) => m.prUrl === last) ?? pasted)?.id ?? null;
}
