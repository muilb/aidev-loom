// Lịch đọc PR (F10 R12; T-10-37): nền mỗi 5 phút với PR còn mở và có thay đổi trong 14 ngày; người dùng mở màn hay bấm "Đọc lại" thì
// đọc ngay. Không có PR tới hạn → không gọi `gh`.
import type { PrForeignCommits, PrReadError, PrReading } from '@aidev/contracts';
import { prSessions, readSessionRow } from '@aidev/kernel';
import type { KernelServices } from '@aidev/kernel';
import type { PrRef, PrStore, PrWatch } from './store.ts';
import type { PrViews } from './view.ts';

/** Lượt gọi còn lại của tài khoản GitHub; `resetAt`: giờ được cấp lại. */
export interface PrRate {
  remaining: number;
  limit: number;
  resetAt: number;
}
export type PrRead = { reading: PrReading; foreign: PrForeignCommits | null; rate: PrRate | null } | { error: PrReadError; rate: PrRate | null };
/** Đọc một PR; lỗi mạng, đăng nhập, quyền nằm ở `error`. */
export type ReadPrPort = (pr: PrRef, signal: AbortSignal) => Promise<PrRead>;

const MINUTE = 60_000;
export const PR_POLL = {
  tick: MINUTE,
  every: 5 * MINUTE,
  quiet: 14 * 24 * 60 * MINUTE,
  /** Dưới chừng này phần lượt gọi thì ngừng đọc nền. */
  minRate: 0.2,
  /** Khoảng thử lại khi lỗi liên tiếp; lần sau nữa vẫn là khoảng cuối. */
  retry: [5 * MINUTE, 10 * MINUTE, 20 * MINUTE, 30 * MINUTE],
} as const;
/** Thử lại cũng không đọc được: chỉ đọc khi người dùng mở màn hay bấm "Đọc lại". */
const HOPELESS: ReadonlySet<PrReadError> = new Set(['gh_missing', 'host_unsupported']);

export interface PrScheduleDeps {
  store: PrStore;
  views: Pick<PrViews, 'prOf'>;
  read: ReadPrPort;
  /** Có bản đọc mới, hoặc lý do lỗi mới. */
  onRead(pr: PrRef): void;
  onError(err: unknown): void;
}

export function createPrSchedule({ db, bus, now }: Pick<KernelServices, 'db' | 'bus' | 'now'>, { store, views, read, onRead, onError }: PrScheduleDeps) {
  const abort = new AbortController();
  const reading = new Map<string, Promise<void>>();
  const fails = new Map<string, number>();
  let pausedUntil = 0;
  let ticking = false;

  const active = (watch: PrWatch | null): boolean => !watch?.reading || (watch.reading.state === 'open' && watch.reading.changedAt > now() - PR_POLL.quiet);

  function saveError(pr: PrRef, error: PrReadError): void {
    const n = fails.get(pr.prUrl) ?? 0;
    fails.set(pr.prUrl, n + 1);
    const wait = PR_POLL.retry[Math.min(n, PR_POLL.retry.length - 1)] ?? PR_POLL.every;
    store.saveError(pr, error, !HOPELESS.has(error) && active(store.get(pr.prUrl)) ? now() + wait : null);
  }

  async function readNow(pr: PrRef): Promise<void> {
    const got = await read(pr, abort.signal).catch((err: unknown): PrRead => {
      if (!abort.signal.aborted) onError(err);
      return { error: 'failed', rate: null };
    });
    // Engine đang tắt: DB có thể đã đóng.
    if (abort.signal.aborted) return;
    if (got.rate && got.rate.remaining < got.rate.limit * PR_POLL.minRate) pausedUntil = got.rate.resetAt;
    if ('error' in got) saveError(pr, got.error);
    else {
      fails.delete(pr.prUrl);
      const { state, changedAt } = got.reading;
      store.saveReading(pr, got, state === 'open' && changedAt > now() - PR_POLL.quiet ? now() + PR_POLL.every : null);
    }
    onRead(pr);
  }

  /** Đọc ngay; PR đang được đọc thì chờ lần đọc đó. */
  function refresh(pr: PrRef): Promise<void> {
    const running = reading.get(pr.prUrl);
    if (running) return running;
    const p = readNow(pr).finally(() => reading.delete(pr.prUrl));
    reading.set(pr.prUrl, p);
    return p;
  }

  /** Đưa vào lịch những PR chưa đọc lần nào; PR của session đã im quá 14 ngày thì đợi người dùng mở. */
  function track(sessionId: string): void {
    const pr = views.prOf(sessionId);
    if (pr) store.track(pr, now());
  }
  function trackAll(): void {
    for (const { id: projectId } of db.prepare('SELECT id FROM projects').all<{ id: string }>()) {
      for (const { id, prUrl } of prSessions(db, projectId)) {
        if (prUrl !== null && !store.get(prUrl) && (readSessionRow(db, id)?.updatedAt ?? 0) > now() - PR_POLL.quiet) track(id);
      }
    }
  }

  const stopListening = bus.subscribe((events) => {
    for (const e of events) if ((e.type === 'pr_created' || e.type === 'pr_updated') && e.sessionId !== null) track(e.sessionId);
  });

  return {
    refresh, trackAll,
    /** Đọc lần lượt các PR tới hạn. Lượt trước chưa xong thì bỏ qua lượt này. */
    async tick(): Promise<void> {
      if (ticking) return;
      ticking = true;
      try {
        for (const due of store.due(now())) {
          if (abort.signal.aborted || now() < pausedUntil) return;
          await refresh(due);
        }
      } finally {
        ticking = false;
      }
    },
    stop(): void {
      stopListening();
      abort.abort();
    },
  };
}
export type PrSchedule = ReturnType<typeof createPrSchedule>;
