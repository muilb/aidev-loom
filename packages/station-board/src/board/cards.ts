// Lệnh trên thẻ không cần giữ thẻ: tạo, sửa, sắp thứ tự, chuyển sang "Sẵn sàng" hoặc huỷ, bình luận.
import { STATION_LIMITS, SUGGESTED_CRITERIA_FIELD, type Card, type CardDraft, type StationCommandInput } from '@aidev/contracts';
import { countCards, nextCardNumber, readColumn, writeCard, writePosition } from '../store/cards.ts';
import { appendChange, insertComment, lastSeq } from '../store/changes.ts';
import { newId } from '../store/ids.ts';
import { placeAfter } from '../store/order.ts';
import { readOpenSprint } from '../store/sprints.ts';
import { type CommandContext, type CommandResult, StationRefusal, endOfColumn, moveCard, requireCard, requireCardAt, requireProject, saveCard } from './context.ts';

/** Sau khi bắt đầu làm thì không đổi người phụ trách, để người làm không tự xác nhận xong việc của mình (R21). */
const CAN_REASSIGN: readonly Card['state'][] = ['backlog', 'ready'];

function requireAssignee(ctx: CommandContext, draft: CardDraft): void {
  if (draft.assigneeId === null) return;
  if (ctx.db.prepare('SELECT 1 FROM members WHERE id = ?').get(draft.assigneeId) === undefined) throw new StationRefusal({ code: 'invalid_input' });
}

export function createCard(ctx: CommandContext, { projectId, draft }: StationCommandInput<'card.create'>): CommandResult {
  requireProject(ctx, projectId);
  // Cùng con số với trần app đọc được, để không có thẻ nào app không thấy.
  if (countCards(ctx.db, projectId) >= STATION_LIMITS.cards) throw new StationRefusal({ code: 'limit_reached' });
  requireAssignee(ctx, draft);
  const card: Card = {
    ...draft, id: newId(ctx.now), projectId, number: nextCardNumber(ctx.db, projectId), state: 'backlog', sprintId: null,
    position: endOfColumn(ctx.db, projectId, 'backlog'), blocked: null, prUrl: null, rework: [], rev: 1, createdAt: ctx.now, updatedAt: ctx.now,
  };
  writeCard(ctx.db, card);
  const seq = appendChange(ctx.db, ctx.author, ctx.now, { kind: 'card', projectId, cardId: card.id, action: 'card.create', fields: Object.keys(draft) });
  return { seq, createdId: card.id, card };
}

export function updateCard(ctx: CommandContext, { cardId, expectedRev, draft, suggested = [] }: StationCommandInput<'card.update'>): CommandResult {
  const card = requireCardAt(ctx, cardId, expectedRev);
  if (suggested.some((line) => !draft.criteria.includes(line))) throw new StationRefusal({ code: 'invalid_input' });
  const changed = (Object.keys(draft) as (keyof CardDraft)[]).filter((k) => JSON.stringify(draft[k]) !== JSON.stringify(card[k]));
  if (changed.length === 0) return { seq: lastSeq(ctx.db, card.projectId), card };
  if (changed.includes('assigneeId')) {
    if (!CAN_REASSIGN.includes(card.state)) throw new StationRefusal({ code: 'move_refused', refusal: 'not_allowed' });
    requireAssignee(ctx, draft);
  }
  // Dòng đã có sẵn trên thẻ thì không phải vừa nhận từ gợi ý.
  const fromAi = suggested.some((line) => !card.criteria.includes(line));
  const fields = [...changed, ...(fromAi ? [SUGGESTED_CRITERIA_FIELD] : [])];
  return saveCard(ctx, card, Object.fromEntries(changed.map((k) => [k, draft[k]])), { action: 'card.update', fields });
}

export function orderCard(ctx: CommandContext, { cardId, afterId }: StationCommandInput<'card.order'>): CommandResult {
  const card = requireCard(ctx, cardId);
  const others = readColumn(ctx.db, card.projectId, card.state).filter((s) => s.id !== cardId);
  if (afterId !== null && !others.some((s) => s.id === afterId)) throw new StationRefusal({ code: 'invalid_input' });
  // Mỗi thẻ đổi vị trí có một dòng riêng, vì app khác nhận thay đổi theo từng thẻ.
  for (const slot of placeAfter(others, cardId, afterId)) {
    writePosition(ctx.db, slot);
    appendChange(ctx.db, ctx.author, ctx.now, { kind: 'card', projectId: card.projectId, cardId: slot.id, action: 'card.order', fields: ['position'] });
  }
  return { seq: lastSeq(ctx.db, card.projectId), card: requireCard(ctx, cardId) };
}

export function moveCardTo(ctx: CommandContext, { cardId, expectedRev, to }: StationCommandInput<'card.move'>): CommandResult {
  const card = requireCardAt(ctx, cardId, expectedRev);
  const sprintId = readOpenSprint(ctx.db, card.projectId)?.id ?? null;
  // App đã hỏi xác nhận trước khi gửi `cancelled` (R9).
  const facts = { hasOpenSprint: sprintId !== null, confirmed: true };
  return moveCard(ctx, card, to, facts, { action: 'card.move', ...(to === 'ready' ? { patch: { sprintId } } : {}) });
}

export function commentCard(ctx: CommandContext, { cardId, text }: StationCommandInput<'card.comment'>): CommandResult {
  const card = requireCard(ctx, cardId);
  const id = newId(ctx.now);
  insertComment(ctx.db, { id, cardId, memberId: ctx.author.memberId, at: ctx.now, text });
  return { seq: appendChange(ctx.db, ctx.author, ctx.now, { kind: 'comment', projectId: card.projectId, cardId, action: 'card.comment' }), createdId: id };
}
