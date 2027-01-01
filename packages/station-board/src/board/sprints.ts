// Mở và đóng sprint (F17 R8): mỗi project một sprint mở; đóng thì từng thẻ chưa xong phải có chỗ đi.
import type { Card, Sprint, StationCommandInput } from '@aidev/contracts';
import { appendChange, lastSeq } from '../store/changes.ts';
import { newId } from '../store/ids.ts';
import { insertSprint, markSprintClosed, readOpenSprint, readSprint, readUnfinished } from '../store/sprints.ts';
import { type CommandContext, type CommandResult, StationRefusal, endOfColumn, requireCard, requireProject, saveCard } from './context.ts';

function start(ctx: CommandContext, projectId: string, draft: Omit<Sprint, 'id' | 'projectId' | 'state'>): string {
  const id = newId(ctx.now);
  insertSprint(ctx.db, { ...draft, id, projectId, state: 'open' }, ctx.now);
  appendChange(ctx.db, ctx.author, ctx.now, { kind: 'sprint', projectId, sprintId: id, action: 'sprint.open', fields: Object.keys(draft) });
  return id;
}

export function openSprint(ctx: CommandContext, { projectId, sprint }: StationCommandInput<'sprint.open'>): CommandResult {
  requireProject(ctx, projectId);
  if (readOpenSprint(ctx.db, projectId)) throw new StationRefusal({ code: 'sprint_already_open' });
  const createdId = start(ctx, projectId, sprint);
  return { seq: lastSeq(ctx.db, projectId), createdId };
}

/**
 * Đóng sprint được khi mỗi thẻ chưa xong được nêu đúng một lần (R8). Chỉ thẻ "Sẵn sàng" về backlog được: thẻ đang làm hoặc chờ review
 * đã có người làm, nên chỉ sang được sprint sau.
 */
function everyCardPlaced(unfinished: readonly Pick<Card, 'id' | 'state'>[], toBacklog: readonly string[], toNext: readonly string[]): boolean {
  const [backlog, next] = [new Set(toBacklog), new Set(toNext)];
  // Đủ số lượng và thẻ nào cũng có mặt thì không thể có thẻ lạ hay thẻ nêu hai lần.
  if (toBacklog.length + toNext.length !== unfinished.length) return false;
  return unfinished.every((c) => (backlog.has(c.id) ? c.state === 'ready' : next.has(c.id)));
}

export function closeSprint(ctx: CommandContext, { sprintId, toBacklog, toNext, next }: StationCommandInput<'sprint.close'>): CommandResult {
  const sprint = readSprint(ctx.db, sprintId);
  if (sprint?.state !== 'open') throw new StationRefusal({ code: 'not_found' });
  if (!everyCardPlaced(readUnfinished(ctx.db, sprintId), toBacklog, toNext)) throw new StationRefusal({ code: 'sprint_cards' });
  const { projectId } = sprint;
  markSprintClosed(ctx.db, sprintId, ctx.now);
  appendChange(ctx.db, ctx.author, ctx.now, { kind: 'sprint', projectId, sprintId, action: 'sprint.close', fields: ['state'] });
  const nextId = next && start(ctx, projectId, next);
  // Đưa về backlog là phần của R8, không phải một lần chuyển trong bảng R9, nên không hỏi `checkMove`.
  for (const id of toBacklog) {
    const card = requireCard(ctx, id);
    const patch = { state: 'backlog', sprintId: null, position: endOfColumn(ctx.db, projectId, 'backlog') } as const;
    saveCard(ctx, card, patch, { action: 'sprint.close', moved: { from: card.state, to: 'backlog' } });
  }
  for (const id of toNext) saveCard(ctx, requireCard(ctx, id), { sprintId: nextId }, { action: 'sprint.close' });
  return { seq: lastSeq(ctx.db, projectId), ...(nextId !== null ? { createdId: nextId } : {}) };
}
