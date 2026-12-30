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

/** Ghi xuống đĩa sau chừng này: nối lại sau khi mất mạng thì trạm đẩy hàng trăm thay đổi liền nhau, mà mỗi lần ghi là cả bảng. */
export const SAVE_MS = 500;

interface Held {
  board: BoardSnapshot;
  at: number;
  saved: boolean;
}

/** Bảng đang mở nằm trong bộ nhớ. Đĩa chậm hơn tối đa `SAVE_MS`; tắt ngang thì mất chừng đó, và lần mở sau tải lại cả bảng. */
export function createCache({ db, now }: Pick<BoardServices, 'db' | 'now'>) {
  const held = new Map<string, Held>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  function flush(): void {
    clearTimeout(timer);
    timer = undefined;
    for (const [projectId, h] of held) if (!h.saved) {
      try {
        db.prepare(`INSERT INTO board_cache (project_id, epoch, last_seq, board_json, fetched_at) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT (project_id) DO UPDATE SET epoch = excluded.epoch, last_seq = excluded.last_seq, board_json = excluded.board_json,
          fetched_at = excluded.fetched_at`).run(projectId, h.board.epoch, h.board.seq, JSON.stringify(h.board), h.at);
        h.saved = true;
      } catch {
        // Bản sao chỉ để xem và bộ nhớ vẫn đúng: lần đổi sau ghi lại.
      }
    }
  }

  function save(projectId: string, board: BoardSnapshot): void {
    held.set(projectId, { board, at: now(), saved: false });
    timer ??= setTimeout(flush, SAVE_MS).unref();
  }

  /** Bản lưu của app bản khác không đọc được, hoặc của project ghép trước đó → coi như chưa có. */
  function read(projectId: string, stationId: string): BoardSnapshot | null {
    const open = held.get(projectId)?.board;
    if (open) return open.project.id === stationId ? open : null;
    const row = db.prepare('SELECT board_json AS json, fetched_at AS at FROM board_cache WHERE project_id = ?').get<{ json: string; at: number }>(projectId);
    const stored = row && BoardSnapshotSchema.safeParse(JSON.parse(row.json));
    if (!stored?.success || stored.data.project.id !== stationId) return null;
    held.set(projectId, { board: stored.data, at: row?.at ?? 0, saved: true });
    return stored.data;
  }

  function forget(projectId: string): void {
    held.delete(projectId);
    db.prepare('DELETE FROM board_cache WHERE project_id = ?').run(projectId);
  }

  return {
    read, save, flush, forget,
    /** Không còn bản để áp vào → ném lỗi, để bên nghe tải lại cả bảng thay vì thiếu mất một thay đổi. */
    apply(projectId: string, stationId: string, change: StationChange): void {
      const board = read(projectId, stationId);
      if (!board) throw new Error('không có bản sao bảng để áp thay đổi');
      save(projectId, applyChange(board, change));
    },
    /** Bỏ bảng của các project không còn trong app. */
    prune(inApp: (projectId: string) => boolean): void {
      for (const { id } of db.prepare('SELECT project_id AS id FROM board_cache').all<{ id: string }>()) if (!inApp(id)) forget(id);
    },
    /** Bỏ mọi bảng của trạm này. Gọi trong transaction của bên gọi. */
    clear(): void {
      held.clear();
      db.exec('DELETE FROM board_cache');
    },
    /** Đang nghe mà vừa hỏi trạm được: bảng vẫn khớp, dù không có thay đổi nào. */
    touch(projectId: string): void {
      const h = held.get(projectId);
      if (!h) return;
      h.at = now();
      if (h.saved) db.prepare('UPDATE board_cache SET fetched_at = ? WHERE project_id = ?').run(h.at, projectId);
    },
    /** Giờ khớp của bảng đang mở. */
    fetchedAt: (projectId: string): number | null => held.get(projectId)?.at ?? null,
    /** Lần cuối bản sao được cập nhật, còn sau khi mở lại app (R24). */
    syncedAt: (): number | null =>
      Math.max(...[...held.values()].map((h) => h.at), db.prepare('SELECT max(fetched_at) AS at FROM board_cache').get<{ at: number | null }>()?.at ?? 0) || null,
  };
}
export type BoardCache = ReturnType<typeof createCache>;
