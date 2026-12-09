// Event bus trong engine: chỉ phát event ĐÃ commit (INV-03). Engine-host nghe bus để đẩy push tới UI.
import type { DomainEventView } from '@aidev/contracts';

export type EventListener = (events: readonly DomainEventView[]) => void;

export interface EventBus {
  /** Phát một lô event đã commit, theo thứ tự id. Listener ném lỗi không chặn listener khác. */
  publish(events: readonly DomainEventView[]): void;
  /** Đăng ký nghe; trả về hàm huỷ. */
  subscribe(listener: EventListener): () => void;
}

export function createEventBus(onError: (err: unknown) => void = () => {}): EventBus {
  const listeners = new Set<EventListener>();
  return {
    publish(events) {
      if (events.length === 0) return;
      for (const l of [...listeners]) {
        try {
          l(events);
        } catch (err) {
          onError(err);
        }
      }
    },
    subscribe(listener) {
      const own = (events: readonly DomainEventView[]) => listener(events);
      listeners.add(own);
      return () => void listeners.delete(own);
    },
  };
}
