// `board.get` và `board.card`: bản sao bảng kèm phần chỉ máy này biết (F17 R19, R24).
import { ApiFailure, type ApiInput, type ApiOutput, apiError, type BoardCard } from '@aidev/contracts';
import type { Taker } from '@aidev/service-board-take';
import type { Connection } from '@aidev/service-station-link';
import type { Accept } from './accept.ts';
import { IS_CLAIM } from './links.ts';
import type { Mirror } from './mirror.ts';
import type { BoardDeps, BoardServices } from './ports.ts';
import type { Track } from './track.ts';

type CardLocal = ApiOutput<'board.get'>['local'][number];

interface Parts {
  mirror: Mirror;
  connection: Connection;
  accept: Accept;
  track: Track;
  skipped: Taker['skipped'];
}

export function createBoardView({ db }: Pick<BoardServices, 'db'>, deps: BoardDeps, { mirror, connection, accept, track, skipped }: Parts) {
  /** Phần của mỗi thẻ chỉ máy này biết. */
  async function locals(projectId: string, cards: readonly BoardCard[]): Promise<CardLocal[]> {
    const accepted = await accept.states(projectId, cards);
    const rows = db.prepare(`SELECT card_id AS id, session_id AS sessionId, closed_at AS closedAt FROM board_link WHERE project_id = ? AND ${IS_CLAIM} ORDER BY attempt`)
      .all<{ id: string; sessionId: string | null; closedAt: number | null }>(projectId);
    const last = new Map(rows.map((r) => [r.id, r]));
    const deviceId = deps.settings.get().joined?.deviceId;
    return cards.map(({ card, claim }) => {
      const link = last.get(card.id);
      const held = link !== undefined && link.closedAt === null && card.state === 'doing' && claim?.deviceId === deviceId;
      const needsPrLink = held && (link.sessionId === null ? card.mode === 'self' : track.needsPrLink(link.sessionId));
      const startRefused = link === undefined || link.closedAt !== null ? skipped({ cardId: card.id, rev: card.rev }) : undefined;
      return { ...(startRefused && { startRefused }), cardId: card.id, accept: accepted.get(card.id) ?? 'none', sessionId: link?.sessionId ?? null, needsPrLink };
    });
  }

  return {
    async get({ projectId, opened }: ApiInput<'board.get'>): Promise<ApiOutput<'board.get'>> {
      const b = await mirror.board(projectId, 'user', opened);
      return { board: b, local: await locals(projectId, b?.cards ?? []), syncedAt: b ? mirror.syncedAt(projectId) : null };
    },
    async card(projectId: string, cardId: string): Promise<ApiOutput<'board.card'>> {
      const found = (await mirror.board(projectId))?.cards.find((c) => c.card.id === cardId);
      const local = found && (await locals(projectId, [found]))[0];
      if (!local) throw new ApiFailure(apiError('not_found', 'Không có thẻ', { reason: 'card_not_found' }));
      const log = await connection.use((c) => c.cardLog(cardId)).catch((err: unknown) => {
        if (err instanceof ApiFailure && err.error.code !== 'internal') return null;
        throw err;
      });
      return { ...found, local, log };
    },
  };
}
