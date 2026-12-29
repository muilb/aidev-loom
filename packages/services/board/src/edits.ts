// Lệnh sửa thẻ và sprint từ màn hình (F17 R5, R8, R9, R21, R22, R28). Gửi thẳng, không xếp hàng: mất mạng thì báo ngay (R24). Bảng
// trên màn hình đổi khi trạm đẩy thay đổi xuống, không đoán trước.
import { ApiFailure, type ApiInput, type StationCommandInput, type StationCommandName, type StationReply, apiError } from '@aidev/contracts';
import { newId } from '@aidev/kernel';
import type { Connection } from './connection.ts';
import { outgoing } from './outgoing.ts';
import type { BoardDeps } from './ports.ts';
import { boardFail } from './problems.ts';

type Accepted = Extract<StationReply, { ok: true }>;
export type Send = <N extends StationCommandName>(name: N, input: StationCommandInput<N>) => Promise<Accepted>;

/** Kiểm và che nội dung trước, rồi mới mở kết nối. */
export const createSend = (connection: Connection): Send => async (name, input) => {
  const command = outgoing(name, input);
  return connection.use((c) => c.command(newId(), command));
};

export function created({ createdId }: Accepted): string {
  if (createdId === undefined) throw new ApiFailure(apiError('internal', 'Trạm trả lời không đúng', { reason: 'station_reply' }));
  return createdId;
}

export function claimed({ claimToken }: Accepted): string {
  if (claimToken === undefined) throw new ApiFailure(apiError('internal', 'Trạm trả lời không đúng', { reason: 'station_reply' }));
  return claimToken;
}

/** Mã project trên trạm đã ghép. */
export function linkedStation(deps: BoardDeps, projectId: string): string {
  const id = deps.projects.get(projectId)?.linkedId ?? null;
  if (id === null) throw boardFail('conflict', 'project_not_linked');
  return id;
}

export function createEdits(deps: BoardDeps, send: Send) {
  return {
    async saveCard(input: ApiInput<'board.card.save'>): Promise<{ id: string }> {
      const projectId = linkedStation(deps, input.projectId);
      if (!('cardId' in input)) return { id: created(await send('card.create', { projectId, draft: input.draft })) };
      const { cardId, expectedRev, draft } = input;
      await send('card.update', { cardId, expectedRev, draft });
      return { id: cardId };
    },
    async moveCard(input: ApiInput<'board.card.move'>): Promise<void> {
      linkedStation(deps, input.projectId);
      const { cardId } = input;
      if ('to' in input) await send('card.move', { cardId, expectedRev: input.expectedRev, to: input.to });
      else await send('card.order', { cardId, afterId: input.afterId });
    },
    async comment({ projectId, cardId, text }: ApiInput<'board.card.comment'>): Promise<void> {
      linkedStation(deps, projectId);
      await send('card.comment', { cardId, text });
    },
    async review(input: ApiInput<'board.card.review'>): Promise<void> {
      linkedStation(deps, input.projectId);
      const { cardId, expectedRev } = input;
      await send('card.review', { cardId, expectedRev, rework: input.verdict === 'rework' ? input.reason : null });
    },
    async openSprint(input: ApiInput<'board.sprint.open'>): Promise<{ id: string }> {
      return { id: created(await send('sprint.open', { projectId: linkedStation(deps, input.projectId), sprint: input.sprint })) };
    },
    async closeSprint({ projectId, ...input }: ApiInput<'board.sprint.close'>): Promise<void> {
      linkedStation(deps, projectId);
      await send('sprint.close', input);
    },
  };
}
