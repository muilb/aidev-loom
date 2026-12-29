// Bản sao bảng ở `board_cache` (F17 §6): để xem, tải lại được, không phải nguồn sự thật. Mỗi project trên máy một dòng.
import { type BoardSnapshot, BoardSnapshotSchema, type StationChange } from '@aidev/contracts';
import type { BoardServices } from './ports.ts';

function put<T>(items: readonly T[], next: T, id: (item: T) => string): T[] {
  const at = items.findIndex((i) => id(i) === id(next));
  return at < 0 ? [...items, next] : items.with(at, next);
}

export function applyChange(board: BoardSnapshot, { seq, change }: StationChange): BoardSnapshot {
  if (change.type === 'card') return { ...board, seq, cards: put(board.cards, { card: change.card, claim: change.claim }, (c) => c.card.id) };
  if (change.type === 'sprint') return { ...board, seq, sprints: put(board.sprints, change.sprint, (s) => s.id) };
  return change.type === 'members' ? { ...board, seq, members: change.members } : { ...board, seq };
}

export function createCache({ db, now }: Pick<BoardServices, 'db' | 'now'>) {
  return {
    forget(projectId: string): void {
      db.prepare('DELETE FROM board_cache WHERE project_id = ?').run(projectId);
    },
    save(projectId: string, board: BoardSnapshot): void {
      db.prepare(`INSERT INTO board_cache (project_id, epoch, last_seq, board_json, fetched_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (project_id) DO UPDATE SET epoch = excluded.epoch, last_seq = excluded.last_seq, board_json = excluded.board_json,
        fetched_at = excluded.fetched_at`).run(projectId, board.epoch, board.seq, JSON.stringify(board), now());
    },
    /** Bản lưu của app bản khác không đọc được, hoặc của project ghép trước đó → coi như chưa có. */
    read(projectId: string, stationId: string): BoardSnapshot | null {
      const row = db.prepare('SELECT board_json AS json FROM board_cache WHERE project_id = ?').get<{ json: string }>(projectId);
      const board = row && BoardSnapshotSchema.safeParse(JSON.parse(row.json));
      return board?.success && board.data.project.id === stationId ? board.data : null;
    },
    /** Lần cuối bản sao được cập nhật, còn sau khi mở lại app (R24). */
    syncedAt: (): number | null => db.prepare('SELECT max(fetched_at) AS at FROM board_cache').get<{ at: number | null }>()?.at ?? null,
  };
}
export type BoardCache = ReturnType<typeof createCache>;
