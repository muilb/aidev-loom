// Giữ bản sao bảng khớp với trạm (F17 R24, R32): tải trọn bảng rồi áp từng thay đổi trạm đẩy xuống. Mất mạng thì vẫn xem được
// bản cuối. Chỉ theo dõi project mà màn hình đã mở.
import { ApiFailure, type BoardSnapshot, type StationChange } from '@aidev/contracts';
import { boardFail, type Connection, listenChanges, type StationClient, StationFailure } from '@aidev/service-station-link';
import type { BoardCache } from './cache.ts';
import { createCatchUp } from './catch-up.ts';
import type { BoardDeps } from './ports.ts';
import { createWatches, unlisten, type Watch, type Watches } from './watches.ts';

/** Tải hỏng vì chính bảng đó thì tải ngay lại cũng vậy, mà mỗi lần là cả bảng: chờ gấp đôi sau mỗi lần. */
export const RELOAD_MS = { first: 60_000, max: 1_800_000 } as const;
/** Bản sao không được nghe mà cũ hơn chừng này thì tải lại trước khi dùng. */
export const STALE_MS = 60_000;
/** Bảng đang xem mà không nghe được: cứ `CHECK_MS` xem một lần, tải từ `REFRESH_MS` trước thì tải lại, nên không bao giờ cũ quá 60 giây. */
export const CHECK_MS = 10_000;
const REFRESH_MS = STALE_MS - CHECK_MS;
/** Màn hình không nói `opened` thì đoán: nó hỏi lại ngay khi có tin `changed`. */
const ANSWER_MS = 5000;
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
      w.bad = null;
    } catch (err) {
      const times = w.bad?.times ?? 0;
      if (badBoard(err)) w.bad = { times: times + 1, error: err, retryAt: now() + Math.min(RELOAD_MS.first * 2 ** times, RELOAD_MS.max) };
      throw err;
    }
  }
  /** Chưa tới lúc tải lại thì trả lại lỗi cũ, kể cả khi màn hình hỏi. */
  const open = (projectId: string, w: Watch): Promise<void> =>
    w.bad && now() < w.bad.retryAt ? Promise.reject(w.bad.error as Error) : (w.loading ??= attempt(projectId, w).finally(() => (w.loading = null)));
  return {
    open,
    /** Không tải được thì `resume` thử lại ở lượt hỏi trạm sau; trạng thái nối đã nói lý do. */
    openQuietly: (projectId: string, w: Watch): void => void open(projectId, w).catch(() => undefined),
  };
}

/** Lần hỏi này của màn hình có phải là người dùng vừa mở bảng không. */
function isOpening(w: Watch, opened: boolean | undefined, cached: boolean, at: number): boolean {
  // Hỏi lại mà app chưa ghi lần mở nào: engine vừa khởi động lại trong lúc màn hình đang mở bảng này.
  if (opened === false) return w.opened === 0;
  return opened === true || !cached || at >= w.answeredUntil;
}

/** Việc theo trạng thái nối, không do ai hỏi bảng. */
function upkeep(watches: Watches, cache: BoardCache, openQuietly: (projectId: string, w: Watch) => void, now: () => number, online: () => boolean, onStop: () => void) {
  const timer = setInterval(() => {
    if (!online()) return;
    for (const [projectId, w] of watches.all) {
      const unheard = !w.stop || w.stream === 'refused';
      if (unheard && w.viewed && now() - w.askedAt >= REFRESH_MS) openQuietly(projectId, w);
    }
  }, CHECK_MS).unref();
  return {
    stop: () => (clearInterval(timer), onStop()),
    /** Vừa hỏi trạm được: mở lại các bảng được nghe mà đã ngừng. */
    resume(): void {
      for (const [projectId, w] of watches.all) {
        if (w.stream === 'live') cache.touch(projectId);
        else if (!w.stop && watches.listenable(w)) openQuietly(projectId, w);
      }
    },
    /** Kết nối cũ đã đóng: ngừng nghe, giữ danh sách để `resume` mở lại. */
    pause(): void {
      for (const w of watches.all.values()) {
        unlisten(w);
        w.bad = null;
      }
    },
  };
}

function freshness(cache: BoardCache, now: () => number, online: () => boolean) {
  const old = (projectId: string, w: Watch): boolean =>
    !(w.stream === 'live' && online()) && now() - (cache.fetchedAt(projectId) ?? 0) >= STALE_MS;
  return {
    /** Từ 60 giây mà không biết trạm đã đổi gì: máy không được lấy việc theo bản này. */
    old,
    /** Cần tải lại trước khi trả. Mất nối thì không, để màn hình có ngay bản đang có. */
    stale: (projectId: string, w: Watch): boolean => w.stream !== 'live' && online() && old(projectId, w),
  };
}

/** Bản cuối đang có, cũ mấy cũng trả và không hỏi trạm: chỉ để nói vì sao máy đang chờ, không để lấy việc. */
const lastCopy = (cache: BoardCache, deps: BoardDeps) => (projectId: string): BoardSnapshot | null => {
  const linkedId = deps.projects.get(projectId)?.linkedId ?? null;
  return linkedId === null ? null : cache.read(projectId, linkedId);
};

/**
 * Bảng để dựa vào mà giữ thẻ (R11). Luồng nghe đang đứt thì bản sao có thể thuộc đợt dữ liệu cũ của trạm (R32): app nối lại được không có
 * nghĩa là luồng nghe đã nối, và trạm vừa khôi phục có thể có đúng số bản cũ. Nên tải lại, kể cả khi bản sao còn mới; không tải được thì ném lỗi.
 */
function forClaim(watches: Watches, cache: BoardCache, board: (projectId: string, by: 'user' | 'app') => Promise<BoardSnapshot | null>, open: (projectId: string, w: Watch) => Promise<void>) {
  return async (projectId: string, by: 'user' | 'app'): Promise<BoardSnapshot | null> => {
    const b = await board(projectId, by);
    const w = watches.all.get(projectId);
    if (!b || !w || w.stream === 'live') return b;
    const { loads } = w;
    await open(projectId, w);
    // Kết nối đổi giữa lúc tải: bản vừa tải bị bỏ mà không có lỗi nào.
    if (w.loads === loads) throw boardFail('conflict', 'station_offline');
    return cache.read(projectId, w.stationId);
  };
}

/** `cardId`: chỉ thẻ đó đổi; `null` = cả bảng. */
type Changed = (projectId: string, cardId: string | null) => void;

/** Nghe một bảng từ số `from.seq`, áp từng thay đổi vào bản sao. */
function listener(cache: BoardCache, connection: Connection, changed: Changed, notes: (projectId: string) => void, online: () => boolean) {
  return function listen(projectId: string, w: Watch, client: StationClient, from: BoardSnapshot): () => void {
    return listenChanges(client, { projectId: w.stationId, epoch: from.epoch, after: from.seq }, {
      onOnline() {
        w.stream = 'live';
        notes(projectId);
        if (!online()) connection.check();
      },
      onChange(change) {
        cache.apply(projectId, w.stationId, change);
        w.moved();
        changed(projectId, changedCard(change.change));
      },
      onNotes: () => notes(projectId),
      onOffline(problem) {
        w.stream = problem.kind === 'refused' && problem.error.code === 'too_many_attempts' ? 'refused' : 'waiting';
        w.moved();
        connection.check();
      },
      // Trạm đổi đợt dữ liệu (R32) cũng vào đây: hỏi trạm được thì `resume` tải lại cả bảng.
      onEnd() {
        unlisten(w);
        w.moved();
        connection.check();
      },
    });
  };
}

export function createMirror(cache: BoardCache, deps: BoardDeps, connection: Connection, { now, changed, notes }: { now(): number; changed: Changed; /** Ghi nhớ của project trên trạm vừa đổi, hoặc vừa nghe lại được. */ notes(projectId: string): void }) {
  const watches = createWatches();
  const online = (): boolean => connection.view().connection === 'online';
  const listen = listener(cache, connection, changed, notes, online);

  async function load(projectId: string, w: Watch): Promise<void> {
    w.askedAt = now();
    const { client, board } = await connection.use((c) => fetchBoard(c, w.stationId));
    if (watches.all.get(projectId) !== w || !connection.isOpen(client)) return;
    const known = cache.read(projectId, w.stationId) !== null;
    // Đang đợi trạm cho nghe thì nghe lại từ bản mới, không từ số cũ.
    unlisten(w);
    Object.assign(w, { viewed: false, gone: board === null, loads: w.loads + 1 });
    if (board === null) cache.forget(projectId);
    else {
      cache.save(projectId, board);
      w.moved();
      if (watches.listenable(w)) w.stop = listen(projectId, w, client, board);
      else w.answeredUntil = now() + ANSWER_MS;
    }
    // Trạm vẫn không có project này: báo nữa thì màn hình hỏi lại, app lại tải, cứ thế mãi.
    if (known || board !== null) changed(projectId, null);
  }

  const { open, openQuietly } = opener(load, now);

  const catchUp = createCatchUp(watches, cache, open);
  const { old, stale } = freshness(cache, now, online);

  /**
   * Bản sao hiện có; chưa có, hoặc không được nghe mà đã cũ, thì tải trước khi trả. `by`: `app` = máy tự đọc (tự lấy thẻ), không tính
   * là người dùng mở bảng nên không giành chỗ nghe. `opened`: màn hình nói vừa mở bảng hay chỉ hỏi lại; hỏi lại thì không giành chỗ của bảng khác; bản cũ từ 60 giây mà không tải lại được thì ném lỗi, không trả bản cũ. `null` = chưa ghép, hoặc chưa nối được lần nào. Trạm trả bảng sai dạng hay quá lớn → ném lỗi. */
  async function board(projectId: string, by: 'user' | 'app' = 'user', opened?: boolean): Promise<BoardSnapshot | null> {
    const linkedId = deps.projects.get(projectId)?.linkedId ?? null;
    if (linkedId === null || deps.settings.get().joined === null) return null;
    const w = watches.of(projectId, linkedId);
    const cached = cache.read(projectId, linkedId);
    if (by === 'user') {
      w.viewed = true;
      if (watches.listenable(w) || isOpening(w, opened, cached !== null, now())) watches.open(w);
    }
    if (by === 'app' && cached && !online() && old(projectId, w)) throw boardFail('conflict', 'station_offline');
    if (cached && !stale(projectId, w)) {
      if (!w.stop && watches.listenable(w)) openQuietly(projectId, w);
      return cached;
    }
    if (!cached && w.stop) return null;
    await open(projectId, w).catch((err: unknown) => ((by === 'app' && cached) || (!cached && badBoard(err)) ? Promise.reject(err as Error) : undefined));
    const fresh = cache.read(projectId, linkedId);
    // Kết nối đổi giữa lúc tải: bản vừa tải bị bỏ, không có lỗi nào.
    if (by === 'app' && fresh && old(projectId, w)) throw boardFail('conflict', 'station_offline');
    return fresh;
  }

  return {
    close: watches.close, board, current: forClaim(watches, cache, board, open), last: lastCopy(cache, deps),
    syncedAt: cache.fetchedAt,
    expect: catchUp.expect, settled: catchUp.settled,
    ...upkeep(watches, cache, openQuietly, now, online, catchUp.stop),
  };
}
export type Mirror = ReturnType<typeof createMirror>;
