// `board.get` và `board.card`: bản sao bảng kèm phần chỉ máy này biết (F17 R24).
import { ApiFailure, type ApiOutput, apiError, type BoardCard } from '@aidev/contracts';
import type { Connection } from './connection.ts';
import type { Mirror } from './mirror.ts';
import type { BoardServices } from './ports.ts';

type CardLocal = ApiOutput<'board.get'>['local'][number];

export function createBoardView({ db }: Pick<BoardServices, 'db'>, mirror: Mirror, connection: Connection) {
  /** Phần của mỗi thẻ chỉ máy này biết. Việc tự làm và việc đã nhận có ở các task sau. */
  function locals(projectId: string, cards: readonly BoardCard[]): CardLocal[] {
    const rows = db.prepare('SELECT card_id AS id, session_id AS sessionId FROM board_link WHERE project_id = ? ORDER BY attempt')
      .all<{ id: string; sessionId: string | null }>(projectId);
    const last = new Map(rows.map((r) => [r.id, r.sessionId]));
    return cards.map(({ card }) => ({ cardId: card.id, accept: 'none', sessionId: last.get(card.id) ?? null, needsPrLink: false }));
  }

  return {
    async get(projectId: string): Promise<ApiOutput<'board.get'>> {
      const b = await mirror.board(projectId);
      const at = b ? mirror.syncedAt(projectId) : undefined;
      return { board: b, local: locals(projectId, b?.cards ?? []), ...(at !== undefined && { syncedAt: at }) };
    },
    async card(projectId: string, cardId: string): Promise<ApiOutput<'board.card'>> {
      const found = (await mirror.board(projectId))?.cards.find((c) => c.card.id === cardId);
      const local = found && locals(projectId, [found])[0];
      if (!local) throw new ApiFailure(apiError('not_found', 'Không có thẻ', { reason: 'card_not_found' }));
      const log = await connection.use((c) => c.cardLog(cardId)).catch((err: unknown) => {
        if (err instanceof ApiFailure && err.error.code !== 'internal') return null;
        throw err;
      });
      return { ...found, local, log };
    },
  };
}
