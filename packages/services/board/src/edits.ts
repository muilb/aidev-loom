// Lệnh sửa thẻ và sprint từ màn hình (F17 R5, R8, R9, R21, R22, R28). Gửi thẳng, không xếp hàng: mất mạng thì báo ngay (R24). Bảng
// trên màn hình đổi khi trạm đẩy thay đổi xuống, không đoán trước.
import { ApiFailure, type ApiInput, type StationCommandInput, type StationCommandName, type StationReply, apiError } from '@aidev/contracts';
import { newId } from '@aidev/kernel';
import { boardFail, type Connection, outgoing, refusedInput } from '@aidev/service-station-link';
import type { BoardDeps } from './ports.ts';

type Accepted = Extract<StationReply, { ok: true }>;
export type Send = <N extends StationCommandName>(name: N, input: StationCommandInput<N>, commandId?: string) => Promise<Accepted>;

/** Bấm lại đúng nội dung cũ trong chừng này thì coi là gửi lại lần chưa rõ kết quả; lâu hơn là một lần bấm mới. */
const RESEND_MS = 600_000;

/**
 * Kiểm và che nội dung trước, rồi mới mở kết nối. Lệnh đã gửi mà mất câu trả lời thì trạm có thể đã làm rồi: gửi lại một lần bằng
 * cùng mã, trạm trả kết quả cũ (R25). Vẫn không rõ thì nhớ mã, để người dùng bấm lại không tạo thẻ hay bình luận trùng.
 * `accepted`: trạm đã nhận, kèm số thay đổi của lệnh.
 */
export function createSend(connection: Connection, now: () => number, accepted: (input: object, seq: number) => void): Send {
  const unsure = new Map<string, { id: string; at: number }>();
  return async (name, input, commandId) => {
    const command = outgoing(name, input);
    const key = JSON.stringify([command.name, command.input]);
    const last = unsure.get(key);
    unsure.delete(key);
    const id = commandId ?? (last && now() - last.at < RESEND_MS ? last.id : newId());
    let sent = false;
    const attempt = (): Promise<Accepted> => connection.use((c) => ((sent = true), c.command(id, command)));
    const lost = (err: unknown): boolean => sent && err instanceof ApiFailure && err.error.reason === 'station_offline';
    const reply = await attempt().catch((err: unknown) => (lost(err) ? attempt() : Promise.reject(err as Error))).catch((err: unknown) => {
      if (lost(err) && commandId === undefined) unsure.set(key, { id, at: now() });
      throw err;
    });
    accepted(input, reply.seq);
    return reply;
  };
}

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
      const { cardId, expectedRev, draft, suggested } = input;
      const plain = { cardId, expectedRev, draft };
      if (!suggested) return (await send('card.update', plain), { id: cardId });
      // Trạm cũ chưa biết `suggested` thì từ chối cả lệnh và không đổi gì: lưu lại không kèm, lịch sử chỉ thiếu dấu "AI đề xuất" (R49).
      await send('card.update', { ...plain, suggested }).catch((err: unknown) => (refusedInput(err) ? send('card.update', plain) : Promise.reject(err as Error)));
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
