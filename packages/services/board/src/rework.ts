// Lần sửa sau review (F17 R23, R23b, R23c): tìm session trước trên máy này để session mới tách ra, và nơi phần sửa được đẩy lên.
import { type Card, type PrContinues, type ReworkPr, samePr } from '@aidev/contracts';
import { prSessions, readSessionRow, sessionsWithPr } from '@aidev/kernel';
import type { BoardDeps, BoardServices, PlacedPr } from './ports.ts';

type Db = BoardServices['db'];

/** Session tách ra, qua một hay nhiều lần, từ một trong `roots`. */
function descends(db: Db, id: string, roots: ReadonlySet<string>): boolean {
  for (let at: string | null = id; at !== null; at = readSessionRow(db, at)?.parentId ?? null) if (roots.has(at)) return true;
  return false;
}

/**
 * Session đẩy gần nhất lên PR bị yêu cầu sửa, gồm cả session sửa theo góp ý vốn không gắn với thẻ. `null` = làm lại từ branch base: máy
 * này chưa làm thẻ, hoặc PR gần nhất do máy khác làm, nên tách từ session cũ hơn ở đây sẽ mất phần của máy kia.
 */
export function previousSession(db: Db, projectId: string, card: Card): string | null {
  const last = card.rework.at(-1)?.prUrl;
  if (last === undefined) return null;
  const worked = db.prepare('SELECT session_id AS id FROM board_link WHERE card_id = ? AND session_id IS NOT NULL').all<{ id: string }>(card.id).map((r) => r.id);
  if (worked.length === 0) return null;
  const roots = new Set(worked);
  const pushed = prSessions(db, projectId).find((s) => s.prUrl !== null && samePr(s.prUrl, last) && descends(db, s.id, roots));
  if (pushed) return pushed.id;
  // Session hỏng trước bước tạo PR không phải lần làm được review.
  const made = sessionsWithPr(db, worked);
  // `prUrl` null: máy không tự tạo được PR (không có `gh`), người dùng đã dán link nên không so được. Chỉ tin khi máy này làm đủ
  // số lần đã review; thiếu là có lần do máy khác làm.
  return (made.length >= card.rework.length ? made.find((m) => m.prUrl === null)?.id : undefined) ?? null;
}

/** PR của lần sửa tách từ `sessionId`. PR dán tay thì máy không đọc: luôn mở PR mới (F10 R15). */
export async function reworkPr(port: BoardDeps['pr'], sessionId: string, card: Card): Promise<PlacedPr | null> {
  const placed = await port?.look(sessionId);
  if (placed) return placed;
  const prUrl = card.rework.at(-1)?.prUrl;
  if (prUrl === undefined) return null;
  return { prUrl, headSha: null, foreign: null, branch: null, block: null, newPrReason: new URL(prUrl).host === 'github.com' ? 'gh_missing' : 'host_unsupported' };
}

/** Nơi sửa đã nhận, như ở `board_accept`. */
export interface Chosen {
  /** `null` = không phải lần sửa, hoặc làm lại từ base. */
  prTarget: 'continue' | 'new_pr' | null;
  prHead: string | null;
}

/**
 * Điều đã nhận còn đúng với PR lúc này. Commit cuối đổi mà mọi commit đều do app đẩy (lần sửa theo góp ý vừa xong, R23c) thì không phải
 * nhận lại. Chưa đọc được PR thì chưa biết, lần nhận còn (AC-17-42).
 */
export function stillChosen({ prTarget, prHead }: Chosen, pr: ReworkPr | null): boolean {
  if (pr === null || prTarget === null) return pr === null && prTarget === null;
  if (prTarget === 'new_pr' || pr.headSha === null) return true;
  return pr.newPrReason === null && (pr.headSha === prHead || pr.foreign === null);
}

/** Đã chọn mở PR mới thì không cần đọc PR cũ, chỉ phải đợi session đang sửa nó. */
export const blockOf = ({ prTarget }: Chosen, pr: ReworkPr | null): ReworkPr['block'] => (pr?.block === 'pr_unreadable' && prTarget !== 'continue' ? null : (pr?.block ?? null));

export const continuesOf = ({ prTarget }: Chosen, pr: PlacedPr | null): PrContinues | null =>
  prTarget === 'continue' && pr?.headSha && pr.branch ? { prUrl: pr.prUrl, branch: pr.branch, sha: pr.headSha } : null;
