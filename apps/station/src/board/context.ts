// Phần chung của mọi lệnh trên bảng: ai gửi, lỗi trả về, và một chỗ duy nhất ghi thẻ kèm lịch sử.
import type { Db } from '@aidev/adapter-store';
import { checkMove, type Card, type CardState, type MoveFacts, type StationError, type StationReply } from '@aidev/contracts';
import { readCard, writeCard } from '../store/cards.ts';
import { appendChange, type Change } from '../store/changes.ts';
import { endClaim } from '../store/claims.ts';
import { POSITION_GAP } from '../store/order.ts';

export interface CommandContext {
  db: Db;
  now: number;
  /** Thành viên và máy đã xác thực bằng khoá máy. */
  author: { memberId: string; deviceId: string };
}
export type CommandResult = Omit<Extract<StationReply, { ok: true }>, 'ok'>;

/** `refused`: người gửi nhận lỗi nhưng phần đã ghi vẫn giữ, chỉ dùng cho kết quả từ mã giữ cũ (R27). */
export type HandlerResult = CommandResult | { refused: StationError };

/** Lệnh bị từ chối: transaction bỏ hết, người gửi nhận `error`. */
export class StationRefusal extends Error {
  readonly error: StationError;
  constructor(error: StationError) {
    super(error.code);
    this.name = 'StationRefusal';
    this.error = error;
  }
}

export function requireProject(ctx: CommandContext, projectId: string): void {
  if (ctx.db.prepare('SELECT 1 FROM projects WHERE id = ?').get(projectId) === undefined) throw new StationRefusal({ code: 'not_found' });
}

export function requireCard(ctx: CommandContext, cardId: string): Card {
  const card = readCard(ctx.db, cardId);
  if (!card) throw new StationRefusal({ code: 'not_found' });
  return card;
}

/** Thẻ ở đúng số bản người gửi đang thấy; khác thì từ chối kèm bản hiện tại (R28). */
export function requireCardAt(ctx: CommandContext, cardId: string, expectedRev: number): Card {
  const card = requireCard(ctx, cardId);
  if (card.rev !== expectedRev) throw new StationRefusal({ code: 'card_changed', card });
  return card;
}

/** Ghi bản mới của thẻ (tăng số bản) cùng một dòng lịch sử. */
export function saveCard(ctx: CommandContext, card: Card, patch: Partial<Card>, change: Pick<Change, 'action' | 'moved' | 'reason' | 'fields'>): CommandResult & { card: Card } {
  const next = { ...card, ...patch, rev: card.rev + 1, updatedAt: ctx.now };
  writeCard(ctx.db, next);
  const seq = appendChange(ctx.db, ctx.author, ctx.now, { kind: 'card', projectId: card.projectId, cardId: card.id, fields: Object.keys(patch), ...change });
  return { seq, card: next };
}

/** Vị trí ở cuối một cột. */
export function endOfColumn(db: Db, projectId: string, state: CardState): number {
  return (db.prepare('SELECT MAX(position) AS n FROM cards WHERE project_id = ? AND state = ?').get<{ n: number | null }>(projectId, state)?.n ?? 0) + POSITION_GAP;
}

/**
 * Đường duy nhất đổi trạng thái thẻ: hỏi `checkMove` (R9), đạt thì đưa thẻ xuống cuối cột mới. Cờ "bị chặn" là của lần làm đang chạy
 * nên tắt theo; mã giữ chỉ còn hiệu lực khi thẻ đang làm hoặc chờ review (INV-24).
 */
export function moveCard(
  ctx: CommandContext, card: Card, to: CardState, facts: MoveFacts, change: { action: string; patch?: Partial<Card>; reason?: string },
): CommandResult & { card: Card } {
  const checked = checkMove(card, to, ctx.author.memberId, facts);
  if (!checked.ok) {
    throw new StationRefusal({ code: 'move_refused', refusal: checked.refusal, ...(checked.gaps ? { gaps: checked.gaps } : {}) });
  }
  if (to !== 'doing' && to !== 'review') endClaim(ctx.db, card.id, ctx.now);
  const patch = { ...change.patch, state: to, position: endOfColumn(ctx.db, card.projectId, to), ...(card.blocked ? { blocked: null } : {}) };
  return saveCard(ctx, card, patch, {
    action: change.action, moved: { from: card.state, to }, ...(change.reason !== undefined ? { reason: change.reason } : {}),
  });
}
