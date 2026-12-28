// Lý do "Chờ check `<tên>` của session #<seq>" (F08 R2b, 02 §6.1; T-08-17): bọc khoá `exclusive` của adapters/process, nhớ
// session nào đang chờ ai. Bọc ở khoá (không ở `onWait` của bước) vì chỉ khoá biết lúc chờ xong: được khoá hoặc bị huỷ.
import { createExclusiveLocks, type ExclusiveLocks } from '@aidev/adapter-process';
import type { QueueReason } from '@aidev/contracts';
import type { StepWaits } from '@aidev/kernel';

/** `sessionId`: id của session theo số; `undefined` (vd. Self-test, `sessionSeq` 0) → không giữ lý do cho lượt chờ đó. */
export function exclusiveWaits(sessionId: (seq: number) => string | undefined, inner: ExclusiveLocks = createExclusiveLocks()): { locks: ExclusiveLocks; waits: StepWaits } {
  const reasons = new Map<string, QueueReason>();
  const watchers = new Set<(id: string) => void>();
  const set = (id: string, r: QueueReason | null): void => {
    if (r) reasons.set(id, r);
    else if (!reasons.delete(id)) return;
    for (const fn of watchers) fn(id);
  };
  const locks: ExclusiveLocks = {
    ...inner,
    async acquire(projectId, group, who, opts = {}) {
      const id = sessionId(who.sessionSeq);
      try {
        return await inner.acquire(projectId, group, who, {
          ...opts,
          onWait(h) {
            opts.onWait?.(h);
            // `sessionSeq` 0 = Self-test của project đang giữ khoá (F08 R7) → null.
            if (id !== undefined) set(id, { kind: 'exclusive_check', check: h.check, sessionSeq: h.sessionSeq > 0 ? h.sessionSeq : null });
          },
        });
      } finally {
        if (id !== undefined) set(id, null);
      }
    },
  };
  return {
    locks,
    waits: {
      reason: (id) => reasons.get(id) ?? null,
      watch(fn) {
        watchers.add(fn);
        return () => void watchers.delete(fn);
      },
    },
  };
}
