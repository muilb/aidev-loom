// Gộp push theo kết nối (NFR-03, 01 §4): event của mọi topic dồn trong cửa sổ ≥ 100 ms rồi gửi một đợt,
// nên mỗi kết nối có tối đa MAX_PUSH_PER_SECOND đợt flush mỗi giây; mỗi đợt gửi một push cho mỗi topic đang có event
// (không giới hạn chung theo số message, để topic `sessions` không làm đói `session:<id>`). Đợt đầu tiên gửi ngay.
import { API_VERSION, MAX_PUSH_PER_SECOND, type PushMessage, type Topic } from '@aidev/contracts';

export const PUSH_WINDOW_MS = Math.ceil(1000 / MAX_PUSH_PER_SECOND);
/** `PushMessageSchema.events` tối đa 1000 phần tử; lô lớn hơn được chia nhiều message trong cùng đợt. */
export const MAX_EVENTS_PER_PUSH = 1000;

export interface PushTimers {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const REAL_TIMERS: PushTimers = {
  now: () => performance.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export interface PushBatcher {
  add(topic: Topic, events: readonly unknown[]): void;
  /** Gửi ngay phần đang chờ, không đợi hết cửa sổ (engine sắp tắt). */
  flush(): void;
  /** Huỷ hẹn giờ, bỏ event chưa gửi (kết nối đã đóng). */
  close(): void;
}

export function createPushBatcher(send: (msg: PushMessage) => void, timers: PushTimers = REAL_TIMERS): PushBatcher {
  const buffer = new Map<Topic, unknown[]>();
  let timer: unknown = null;
  let lastFlush = Number.NEGATIVE_INFINITY;
  let closed = false;

  function flush(): void {
    timer = null;
    lastFlush = timers.now();
    const batches = [...buffer];
    buffer.clear();
    for (const [topic, events] of batches) {
      for (let i = 0; i < events.length; i += MAX_EVENTS_PER_PUSH) {
        send({ apiVersion: API_VERSION, kind: 'push', topic, events: events.slice(i, i + MAX_EVENTS_PER_PUSH) });
      }
    }
  }

  return {
    flush() {
      if (timer === null) return;
      timers.clearTimeout(timer);
      flush();
    },
    add(topic, events) {
      if (closed || events.length === 0) return;
      const list = buffer.get(topic);
      if (list) list.push(...events);
      else buffer.set(topic, [...events]);
      if (timer !== null) return;
      const wait = Math.max(0, lastFlush + PUSH_WINDOW_MS - timers.now());
      timer = timers.setTimeout(flush, wait);
    },
    close() {
      closed = true;
      if (timer !== null) timers.clearTimeout(timer);
      timer = null;
      buffer.clear();
    },
  };
}
