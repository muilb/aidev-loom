// Trạng thái khay (F16 R17, AC-16-12; T-16-10): tooltip và dòng đầu menu "aidev — N đang chạy · M đang chờ", không badge;
// cập nhật khi số đổi, gộp tối đa 1 lần/giây. Không import electron (test được thuần).

/** Khoảng gộp tối thiểu giữa hai lần vẽ lại khay (R17: tối đa 1 lần/giây). */
export const TRAY_REFRESH_MS = 1000;

export interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const realClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export interface Coalescer {
  /** Xin chạy: chạy ngay nếu lần trước đã cách ≥ `ms`, không thì hẹn một lần ở cuối khoảng (gộp mọi lần xin giữa chừng). */
  request(): void;
  /** Chạy ngay (vd. vừa tạo icon khay), huỷ lần đã hẹn. */
  now(): void;
  dispose(): void;
}

/** Gộp lời gọi `fn`: tối đa một lần mỗi `ms`, lần xin cuối không bị mất (chạy ở cuối khoảng). */
export function createCoalescer(fn: () => void, ms: number, clock: Clock = realClock): Coalescer {
  let last = Number.NEGATIVE_INFINITY;
  let timer: unknown = null;
  const run = (): void => {
    if (timer !== null) clock.clearTimeout(timer);
    timer = null;
    last = clock.now();
    fn();
  };
  return {
    request() {
      if (timer !== null) return;
      const wait = last + ms - clock.now();
      if (wait <= 0) run();
      else timer = clock.setTimeout(run, wait);
    },
    now: run,
    dispose() {
      if (timer !== null) clock.clearTimeout(timer);
      timer = null;
    },
  };
}
