// Lần sửa sau review (F17 R23, R23b): tìm session trước trên máy này để session mới tách ra từ commit cuối của nó.
import type { Card } from '@aidev/contracts';
import { nodeLinks, PR_OUTPUT_SQL } from '@aidev/kernel';
import type { BoardServices } from './ports.ts';

const MADE_SQL = `SELECT id, ${PR_OUTPUT_SQL} AS out FROM sessions
  WHERE workspace_pin_json IS NOT NULL AND id IN (SELECT session_id FROM board_link WHERE card_id = ?) ORDER BY seq DESC`;

/**
 * Session đã làm ra PR bị yêu cầu sửa. `null` = làm lại từ branch base: máy này chưa làm thẻ, hoặc PR gần nhất do máy khác làm, nên
 * tách từ session cũ hơn ở đây sẽ mất phần của máy kia.
 */
export function previousSession(db: BoardServices['db'], card: Card): string | null {
  const last = card.rework.at(-1)?.prUrl;
  if (last === undefined) return null;
  // Session hỏng trước bước tạo PR không phải lần làm được review.
  const made = db.prepare(MADE_SQL).all<{ id: string; out: string | null }>(card.id).filter((r) => r.out !== null)
    .map((r) => ({ id: r.id, prUrl: nodeLinks({ workspaceJson: null, prOutputJson: r.out }).prUrl }));
  // `prUrl` null: máy không tự tạo được PR (không có `gh`), người dùng đã dán link nên không so được. Chỉ tin khi máy này làm đủ
  // số lần đã review; thiếu là có lần do máy khác làm.
  const pasted = made.length >= card.rework.length ? made.find((m) => m.prUrl === null) : undefined;
  return (made.find((m) => m.prUrl === last) ?? pasted)?.id ?? null;
}
