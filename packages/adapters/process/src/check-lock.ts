// Khoá `exclusive` của check (F08 R2b, 02 §6.1): theo (project, nhóm), FIFO, chỉ trong bộ nhớ engine — không file khoá
// trên đĩa, engine crash thì mất cùng lease. Chờ khoá không tính vào `timeout` (timeout là của từng process).
import type { AbortSignalLike } from '@aidev/contracts';

/** Ai đang giữ khoá (để bước hiện "Chờ check `<tên>` của session #<seq>"). */
export interface ExclusiveHolder {
  sessionSeq: number;
  check: string;
}

export interface AcquireOptions {
  signal?: AbortSignalLike;
  /** Gọi khi phải chờ, và mỗi lần người giữ khoá đổi trong lúc vẫn chờ. */
  onWait?: (holder: ExclusiveHolder) => void;
}

/** Nhả khoá; gọi nhiều lần không sao. */
export type Release = () => void;

export interface ExclusiveLocks {
  /** Lấy khoá; `null` = bị huỷ trong lúc chờ (không giữ khoá nào). */
  acquire(projectId: string, group: string, who: ExclusiveHolder, opts?: AcquireOptions): Promise<Release | null>;
  /** Người giữ khoá hiện tại (test, chẩn đoán). */
  holder(projectId: string, group: string): ExclusiveHolder | null;
  /** Số lượt đang chờ (test, chẩn đoán). */
  waiting(projectId: string, group: string): number;
}

interface Waiter {
  who: ExclusiveHolder;
  grant: (r: Release | null) => void;
  onWait: ((h: ExclusiveHolder) => void) | undefined;
}

interface Slot {
  holder: ExclusiveHolder | null;
  queue: Waiter[];
}

export function createExclusiveLocks(): ExclusiveLocks {
  const slots = new Map<string, Slot>();
  const keyOf = (projectId: string, group: string) => `${projectId}\0${group}`;

  function release(key: string, slot: Slot): void {
    const next = slot.queue.shift();
    if (!next) {
      slot.holder = null;
      slots.delete(key);
      return;
    }
    slot.holder = next.who;
    next.grant(releaser(key, slot));
    // Người giữ khoá đổi → báo lại cho những lượt vẫn còn chờ.
    for (const w of slot.queue) w.onWait?.(next.who);
  }

  function releaser(key: string, slot: Slot): Release {
    let done = false;
    return () => {
      if (done) return;
      done = true;
      release(key, slot);
    };
  }

  return {
    acquire(projectId, group, who, opts = {}) {
      const { signal, onWait } = opts;
      if (signal?.aborted) return Promise.resolve(null);
      const key = keyOf(projectId, group);
      let slot = slots.get(key);
      if (!slot) {
        slot = { holder: null, queue: [] };
        slots.set(key, slot);
      }
      if (slot.holder === null) {
        slot.holder = who;
        return Promise.resolve(releaser(key, slot));
      }
      const s = slot;
      return new Promise<Release | null>((resolve) => {
        const onAbort = () => {
          const i = s.queue.indexOf(waiter);
          if (i >= 0) s.queue.splice(i, 1);
          resolve(null);
        };
        const waiter: Waiter = {
          who,
          onWait,
          grant: (r) => {
            signal?.removeEventListener('abort', onAbort);
            resolve(r);
          },
        };
        s.queue.push(waiter);
        signal?.addEventListener('abort', onAbort, { once: true });
        if (s.holder) onWait?.(s.holder);
      });
    },
    holder(projectId, group) {
      return slots.get(keyOf(projectId, group))?.holder ?? null;
    },
    waiting(projectId, group) {
      return slots.get(keyOf(projectId, group))?.queue.length ?? 0;
    },
  };
}
