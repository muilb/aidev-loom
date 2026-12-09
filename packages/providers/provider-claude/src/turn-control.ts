// Điều khiển một lượt: ghép signal của kernel + `limits.timeoutMin`, và đua `next()` của stream SDK với abort
// để lượt luôn kết thúc ≤ 5 s sau abort dù SDK chậm đóng (01 §3.3). Dừng vendor (interrupt → close) do `onStop`
// của provider làm (F06 R8); `controller` chỉ là đường cuối, không abort ở đây (S1: abort() mất ≈ 7 s).
import type { AgentRunInput } from '@aidev/contracts';

export interface TurnControl {
  readonly controller: AbortController;
  /** Vì sao lượt bị dừng từ bên ngoài. */
  reason(): 'aborted' | 'timeout' | undefined;
  /** Resolve khi lượt bị dừng (abort hoặc timeout). */
  readonly stopped: Promise<void>;
  dispose(): void;
}

export function turnControl(input: AgentRunInput, onStop?: () => void): TurnControl {
  const controller = new AbortController();
  let why: 'aborted' | 'timeout' | undefined;
  let resolveStopped!: () => void;
  const stopped = new Promise<void>((r) => (resolveStopped = r));
  const stop = (w: 'aborted' | 'timeout') => {
    if (why) return;
    why = w;
    resolveStopped();
    try {
      onStop?.();
    } catch {
      // đóng tài nguyên là best-effort
    }
  };
  const onAbort = () => stop('aborted');
  if (input.signal.aborted) onAbort();
  else input.signal.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => stop('timeout'), Math.max(0, input.limits.timeoutMin * 60_000));
  return {
    controller,
    reason: () => why,
    stopped,
    dispose() {
      clearTimeout(timer);
      input.signal.removeEventListener('abort', onAbort);
    },
  };
}

/** Lặp stream, dừng ngay khi lượt bị dừng (không chờ SDK tự kết thúc). */
export async function* untilStopped<T>(source: AsyncIterable<T>, ctl: TurnControl): AsyncGenerator<T> {
  const it = source[Symbol.asyncIterator]();
  const stop = ctl.stopped.then(() => ({ done: true as const, value: undefined }));
  try {
    for (;;) {
      if (ctl.reason()) return;
      const next = it.next();
      next.catch(() => undefined); // thua cuộc đua mà bị reject sau đó: không thành unhandled rejection
      const r = await Promise.race([next, stop]);
      if (r.done) return;
      yield r.value;
    }
  } finally {
    // Không await: return() của SDK có thể treo khi process đang bị kill.
    void Promise.resolve()
      .then(() => it.return?.())
      .catch(() => undefined);
  }
}
