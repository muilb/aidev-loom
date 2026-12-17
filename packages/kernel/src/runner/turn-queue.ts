// Hàng lượt agent theo provider (02 §5, F12 R8): tối đa `providers.<id>.maxConcurrent` lượt cùng chạy trên mọi session;
// lượt thứ `maxConcurrent + 1` chờ FIFO. Giới hạn đọc mỗi lần cấp nên đổi Settings có hiệu lực ngay (tăng → cấp thêm ở
// lần nhả kế tiếp). Lượt đang chờ không giữ chỗ; huỷ khi đang chờ → rời hàng, không cấp.
import { SCHEDULER_LIMITS } from '@aidev/contracts';
import type { KernelServices } from '../services.ts';
import { type KernelRuntime, runtimeOf } from '../session/runtime.ts';

export interface TurnWaiter {
  sessionId: string;
  provider: string;
  /** Vị trí trong hàng của provider, đếm từ 1. */
  position: number;
}

export interface TurnQueue {
  /** Chờ tới lượt; trả hàm nhả (gọi một lần). `signal` abort khi đang chờ → ném `signal.reason`, không giữ chỗ. */
  acquire(provider: string, sessionId: string, signal: AbortSignal): Promise<() => void>;
  stats(provider: string): { running: number; waiting: number };
  /** Lượt đang chờ của session (để hiện "Chờ lượt <provider>"); null = không chờ. */
  waiting(sessionId: string): TurnWaiter | null;
}

interface Waiter {
  sessionId: string;
  grant(): void;
}

const clamp = (n: number) => Math.min(SCHEDULER_LIMITS.max, Math.max(SCHEDULER_LIMITS.min, Math.floor(n)));

export function createTurnQueue(limit: (provider: string) => number, onChange: (provider: string) => void = () => {}): TurnQueue {
  const running = new Map<string, number>();
  const queues = new Map<string, Waiter[]>();
  const queueOf = (p: string) => {
    let q = queues.get(p);
    if (!q) queues.set(p, (q = []));
    return q;
  };

  function release(provider: string): () => void {
    let done = false;
    return () => {
      if (done) return;
      done = true;
      running.set(provider, (running.get(provider) ?? 1) - 1);
      pump(provider);
      onChange(provider);
    };
  }

  function pump(provider: string): void {
    const q = queueOf(provider);
    while (q.length && (running.get(provider) ?? 0) < clamp(limit(provider))) {
      const next = q.shift();
      running.set(provider, (running.get(provider) ?? 0) + 1);
      next?.grant();
    }
  }

  return {
    acquire(provider, sessionId, signal) {
      if (signal.aborted) return Promise.reject(signal.reason as Error);
      const q = queueOf(provider);
      if (!q.length && (running.get(provider) ?? 0) < clamp(limit(provider))) {
        running.set(provider, (running.get(provider) ?? 0) + 1);
        onChange(provider);
        return Promise.resolve(release(provider));
      }
      return new Promise((resolve, reject) => {
        const onAbort = () => {
          const i = q.indexOf(w);
          if (i >= 0) q.splice(i, 1);
          onChange(provider);
          reject(signal.reason as Error);
        };
        const w: Waiter = {
          sessionId,
          grant: () => {
            signal.removeEventListener('abort', onAbort);
            resolve(release(provider));
          },
        };
        q.push(w);
        signal.addEventListener('abort', onAbort, { once: true });
        onChange(provider);
      });
    },
    stats(provider) {
      return { running: running.get(provider) ?? 0, waiting: queues.get(provider)?.length ?? 0 };
    },
    waiting(sessionId) {
      for (const [provider, q] of queues) {
        const i = q.findIndex((w) => w.sessionId === sessionId);
        if (i >= 0) return { sessionId, provider, position: i + 1 };
      }
      return null;
    },
  };
}

const queues = new WeakMap<KernelRuntime, TurnQueue>();

/** `maxConcurrent` của provider theo Settings (02 §5); vắng = mặc định 2. */
export function providerLimit(rt: KernelRuntime, provider: string): number {
  return clamp(rt.settings.maxConcurrent?.(provider) ?? SCHEDULER_LIMITS.defaultMaxConcurrent);
}

/** Hàng lượt của engine (một cho mỗi runtime); `onChange` chỉ dùng ở lần tạo đầu (engine tạo trước runner). */
export function turnQueueOf(rt: KernelRuntime, onChange?: (provider: string) => void): TurnQueue {
  let q = queues.get(rt);
  if (!q) {
    q = createTurnQueue((p) => providerLimit(rt, p), onChange);
    queues.set(rt, q);
  }
  return q;
}

/** Số lượt đang chạy / đang chờ của provider ở engine này (`providers.status`, F12 R8); chưa gắn runtime → 0. */
export function providerTurns(services: KernelServices, provider: string): { running: number; waiting: number } {
  const rt = runtimeOf(services);
  return rt ? turnQueueOf(rt).stats(provider) : { running: 0, waiting: 0 };
}

const RATE_SQL = `SELECT MAX(json_extract(payload_json, '$.retryAt')) AS until FROM events
  WHERE type = 'agent_rate_limited' AND ts >= ? AND json_extract(payload_json, '$.provider') = ?`;
/** Chờ 429 tối đa 10 phút (02 §5): chỉ cần event trong 10 phút gần nhất. */
const RATE_WINDOW_MS = 10 * 60 * 1000;

/** Mốc hết chờ 429 của provider (event `agent_rate_limited` gần nhất còn hiệu lực); null = không chờ. */
export function rateLimitedUntil(services: KernelServices, provider: string): number | null {
  const now = services.now();
  const until = services.db.prepare(RATE_SQL).get<{ until: number | null }>(now - RATE_WINDOW_MS, provider)?.until ?? null;
  return typeof until === 'number' && until > now ? until : null;
}
