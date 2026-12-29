// Giữ bản sao bảng khớp với trạm (F17 R24, R32): tải trọn bảng rồi áp từng thay đổi trạm đẩy xuống. Mất mạng thì vẫn xem được
// bản cuối. Chỉ theo dõi project mà màn hình đã mở.
import { ApiFailure, type BoardSnapshot, type StationChange } from '@aidev/contracts';
import { type Connection, listenChanges, type StationClient, StationFailure } from '@aidev/service-station-link';
import type { BoardCache } from './cache.ts';
import type { BoardDeps } from './ports.ts';

interface Watch {
  stationId: string;
  loading: Promise<void> | null;
  /** Đang nghe thay đổi; `null` = phải tải lại cả bảng. */
  stop: (() => void) | null;
  /** Số lần liền trạm trả bảng sai dạng hoặc quá lớn, và lúc sớm nhất tự tải lại. */
  failures: number;
  error: unknown;
  retryAt: number;
}
/** Tải hỏng vì chính bảng đó thì tải ngay lại cũng vậy, mà mỗi lần là cả bảng: chờ gấp đôi sau mỗi lần. */
export const RELOAD_MS = { first: 60_000, max: 1_800_000 } as const;
const badBoard = (err: unknown): boolean => !(err instanceof ApiFailure) || err.error.code === 'internal';

const changedCard = (c: StationChange['change']): string | null => (c.type === 'card' ? c.card.id : c.type === 'comment' ? c.cardId : null);

/** `board: null` = trạm không còn project này. */
async function fetchBoard(client: StationClient, stationId: string): Promise<{ client: StationClient; board: BoardSnapshot | null }> {
  try {
    return { client, board: await client.board(stationId) };
  } catch (err) {
    if (err instanceof StationFailure && err.problem.kind === 'refused' && err.problem.error.code === 'not_found') return { client, board: null };
    throw err;
  }
}

/** Mỗi bảng chỉ một lần tải cùng lúc. */
function opener(load: (projectId: string, w: Watch) => Promise<void>, now: () => number) {
  async function attempt(projectId: string, w: Watch): Promise<void> {
    try {
      await load(projectId, w);
      w.failures = 0;
    } catch (err) {
      if (badBoard(err)) Object.assign(w, { error: err, retryAt: now() + Math.min(RELOAD_MS.first * 2 ** w.failures++, RELOAD_MS.max) });
      throw err;
    }
  }
  /** Chưa tới lúc tải lại thì trả lại lỗi cũ, kể cả khi màn hình hỏi. */
  const open = (projectId: string, w: Watch): Promise<void> =>
    w.failures > 0 && now() < w.retryAt ? Promise.reject(w.error as Error) : (w.loading ??= attempt(projectId, w).finally(() => (w.loading = null)));
  return {
    open,
    /** Không tải được thì `resume` thử lại ở lượt hỏi trạm sau; trạng thái nối đã nói lý do. */
    openQuietly: (projectId: string, w: Watch): void => void open(projectId, w).catch(() => undefined),
  };
}

export function createMirror(cache: BoardCache, deps: BoardDeps, connection: Connection, { now, changed }: { now(): number; /** `cardId`: chỉ thẻ đó đổi; `null` = cả bảng. */ changed(projectId: string, cardId: string | null): void }) {
  const watches = new Map<string, Watch>();

  async function load(projectId: string, w: Watch): Promise<void> {
    const { client, board } = await connection.use((c) => fetchBoard(c, w.stationId));
    if (watches.get(projectId) !== w || !connection.isOpen(client)) return;
    if (board === null) cache.forget(projectId);
    else {
      cache.save(projectId, board);
      w.stop = listen(projectId, w, client, board);
    }
    changed(projectId, null);
  }

  function listen(projectId: string, w: Watch, client: StationClient, from: BoardSnapshot): () => void {
    return listenChanges(client, { projectId: w.stationId, epoch: from.epoch, after: from.seq }, {
      onOnline: () => (connection.view().connection === 'online' ? undefined : connection.check()),
      onChange(change) {
        cache.apply(projectId, w.stationId, change);
        changed(projectId, changedCard(change.change));
      },
      onOffline: () => connection.check(),
      // Trạm đổi đợt dữ liệu (R32) cũng vào đây: hỏi trạm được thì `resume` tải lại cả bảng.
      onEnd() {
        w.stop = null;
        connection.check();
      },
    });
  }

  const { open, openQuietly } = opener(load, now);

  function close(projectId: string): void {
    watches.get(projectId)?.stop?.();
    watches.delete(projectId);
  }

  function watch(projectId: string, stationId: string): Watch {
    const old = watches.get(projectId);
    if (old?.stationId === stationId) return old;
    close(projectId);
    const w: Watch = { stationId, loading: null, stop: null, failures: 0, error: null, retryAt: 0 };
    watches.set(projectId, w);
    return w;
  }

  /** Bản sao hiện có; chưa có thì tải. `null` = chưa ghép, hoặc chưa nối được lần nào. Trạm trả bảng sai dạng hay quá lớn → ném lỗi. */
  async function board(projectId: string): Promise<BoardSnapshot | null> {
    const linkedId = deps.projects.get(projectId)?.linkedId ?? null;
    if (linkedId === null || deps.settings.get().joined === null) return null;
    const w = watch(projectId, linkedId);
    const cached = cache.read(projectId, linkedId);
    if (cached && !w.stop) openQuietly(projectId, w);
    if (cached || w.stop) return cached;
    await open(projectId, w).catch((err: unknown) => (badBoard(err) ? Promise.reject(err as Error) : undefined));
    return cache.read(projectId, linkedId);
  }

  return {
    close, board,
    syncedAt: cache.fetchedAt,
    /** Vừa hỏi trạm được: mở lại các bảng đã ngừng nghe. */
    resume(): void {
      for (const [projectId, w] of watches) {
        if (w.stop) cache.touch(projectId);
        else openQuietly(projectId, w);
      }
    },
    /** Kết nối cũ đã đóng: ngừng nghe, giữ danh sách để `resume` mở lại. */
    pause(): void {
      for (const w of watches.values()) {
        w.stop?.();
        w.stop = null;
        w.failures = 0;
      }
    },
  };
}
export type Mirror = ReturnType<typeof createMirror>;
