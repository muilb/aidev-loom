// Giữ bản sao bảng khớp với trạm (F17 R24, R32): tải trọn bảng rồi áp từng thay đổi trạm đẩy xuống. Mất mạng thì vẫn xem được
// bản cuối. Chỉ theo dõi project mà màn hình đã mở.
import { ApiFailure, type BoardSnapshot } from '@aidev/contracts';
import { applyChange, type BoardCache } from './cache.ts';
import { listenChanges } from './changes.ts';
import { type StationClient, StationFailure } from './client.ts';
import type { Connection } from './connection.ts';
import type { BoardDeps } from './ports.ts';

interface Watch {
  stationId: string;
  loading: Promise<void> | null;
  /** Đang nghe thay đổi; `null` = phải tải lại cả bảng. */
  stop: (() => void) | null;
}

/** `board: null` = trạm không còn project này. */
async function fetchBoard(client: StationClient, stationId: string): Promise<{ client: StationClient; board: BoardSnapshot | null }> {
  try {
    return { client, board: await client.board(stationId) };
  } catch (err) {
    if (err instanceof StationFailure && err.problem.kind === 'refused' && err.problem.error.code === 'not_found') return { client, board: null };
    throw err;
  }
}

export function createMirror(cache: BoardCache, deps: BoardDeps, connection: Connection, changed: (projectId: string) => void) {
  const watches = new Map<string, Watch>();

  async function load(projectId: string, w: Watch): Promise<void> {
    const { client, board } = await connection.use((c) => fetchBoard(c, w.stationId));
    if (watches.get(projectId) !== w || !connection.isOpen(client)) return;
    if (board === null) cache.forget(projectId);
    else {
      cache.save(projectId, board);
      w.stop = listen(projectId, w, client, board);
    }
    changed(projectId);
  }

  function listen(projectId: string, w: Watch, client: StationClient, from: BoardSnapshot): () => void {
    return listenChanges(client, { projectId: w.stationId, epoch: from.epoch, after: from.seq }, {
      onOnline: () => (connection.view().connection === 'online' ? undefined : connection.check()),
      onChange(change) {
        const board = cache.read(projectId, w.stationId);
        if (!board) return;
        cache.save(projectId, applyChange(board, change));
        changed(projectId);
      },
      onOffline: () => connection.check(),
      // Trạm đổi đợt dữ liệu (R32) cũng vào đây: hỏi trạm được thì `resume` tải lại cả bảng.
      onEnd() {
        w.stop = null;
        connection.check();
      },
    });
  }

  const open = (projectId: string, w: Watch): Promise<void> => (w.loading ??= load(projectId, w).finally(() => (w.loading = null)));
  /** Không tải được thì `resume` thử lại ở lượt hỏi trạm sau; trạng thái nối đã nói lý do. */
  const openQuietly = (projectId: string, w: Watch): void => void open(projectId, w).catch(() => undefined);

  function close(projectId: string): void {
    watches.get(projectId)?.stop?.();
    watches.delete(projectId);
  }

  function watch(projectId: string, stationId: string): Watch {
    const old = watches.get(projectId);
    if (old?.stationId === stationId) return old;
    close(projectId);
    const w: Watch = { stationId, loading: null, stop: null };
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
    await open(projectId, w).catch((err: unknown) => (err instanceof ApiFailure && err.error.code !== 'internal' ? undefined : Promise.reject(err as Error)));
    return cache.read(projectId, linkedId);
  }

  return {
    close, board,
    /** Đang nối được: mở lại các bảng đã ngừng nghe. */
    resume(): void {
      for (const [projectId, w] of watches) if (!w.stop) openQuietly(projectId, w);
    },
    /** Kết nối cũ đã đóng: ngừng nghe, giữ danh sách để `resume` mở lại. */
    pause(): void {
      for (const w of watches.values()) {
        w.stop?.();
        w.stop = null;
      }
    },
  };
}
export type Mirror = ReturnType<typeof createMirror>;
