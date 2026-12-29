// Cửa vào của mọi lệnh ghi trên bảng: kiểm schema, rồi chạy trong một transaction. Lệnh bị từ chối không để lại gì.
import { STATION_COMMANDS, type StationCommandInput, type StationCommandName, type StationReply } from '@aidev/contracts';
import { commentCard, createCard, moveCardTo, orderCard, updateCard } from './cards.ts';
import { claimCard, releaseCard, reportProgress, reviewCard, submitCard } from './claims.ts';
import { type CommandContext, type HandlerResult, StationRefusal } from './context.ts';
import { createProject } from './projects.ts';
import { closeSprint, openSprint } from './sprints.ts';

export type { CommandContext } from './context.ts';

type Handlers = { [N in StationCommandName]: (ctx: CommandContext, input: StationCommandInput<N>) => HandlerResult };

const HANDLERS: Handlers = {
  'project.create': createProject,
  'card.create': createCard,
  'card.update': updateCard,
  'card.order': orderCard,
  'card.move': moveCardTo,
  'card.comment': commentCard,
  'card.claim': claimCard,
  'card.progress': reportProgress,
  'card.submit': submitCard,
  'card.release': releaseCard,
  'card.review': reviewCard,
  'sprint.open': openSprint,
  'sprint.close': closeSprint,
};

export function runCommand(ctx: CommandContext, name: StationCommandName, input: unknown): StationReply {
  const handler = HANDLERS[name] as (ctx: CommandContext, input: unknown) => HandlerResult;
  const parsed = STATION_COMMANDS[name].safeParse(input);
  if (!parsed.success) return { ok: false, error: { code: 'invalid_input' } };
  try {
    const result = ctx.db.tx(() => handler(ctx, parsed.data));
    return 'refused' in result ? { ok: false, error: result.refused } : { ok: true, ...result };
  } catch (e) {
    if (e instanceof StationRefusal) return { ok: false, error: e.error };
    throw e;
  }
}
