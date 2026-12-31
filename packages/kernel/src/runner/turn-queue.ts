// Hàng lượt agent theo provider (02 §5, F12 R8): tối đa `providers.<id>.maxConcurrent` lượt cùng chạy trên mọi session;
// lượt thứ `maxConcurrent + 1` chờ FIFO. Giới hạn đọc mỗi lần cấp nên đổi Settings có hiệu lực ngay (tăng → cấp thêm ở
// lần nhả kế tiếp). Lượt đang chờ không giữ chỗ; huỷ khi đang chờ → rời hàng, không cấp.
import { type QueueReason, SCHEDULER_LIMITS } from '@aidev/contracts';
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
  /** Session đang giữ một lượt (đã được cấp, chưa nhả). */
  holding(sessionId: string): boolean;
}

/** Báo hàng đổi: `sessionId` = session vừa vào hàng / rời hàng / được cấp / nhả lượt. */
export type TurnQueueChange = (provider: string, sessionId: string) => void;

interface Waiter {
  sessionId: string;
  grant(): void;
}

const clamp = (n: number) => Math.min(SCHEDULER_LIMITS.max, Math.max(SCHEDULER_LIMITS.min, Math.floor(n)));

/** Cộng `d` vào bộ đếm `k`; về 0 → bỏ khoá. */
function bump(m: Map<string, number>, k: string, d: number): void {
  const n = (m.get(k) ?? 0) + d;
  if (n > 0) m.set(k, n);
  else m.delete(k);
}

export function createTurnQueue(limit: (provider: string) => number, onChange: TurnQueueChange = () => {}): TurnQueue {
  /** Lượt đang chạy theo provider; lượt đang giữ theo session. */
  const running = new Map<string, number>();
  const holders = new Map<string, number>();
  const queues = new Map<string, Waiter[]>();
  const queueOf = (p: string) => {
    let q = queues.get(p);
    if (!q) queues.set(p, (q = []));
    return q;
  };

  /** Cấp một lượt cho session; trả hàm nhả (gọi một lần). */
  function grantTo(provider: string, sessionId: string): () => void {
    bump(running, provider, 1);
    bump(holders, sessionId, 1);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      bump(holders, sessionId, -1);
      bump(running, provider, -1);
      pump(provider);
      onChange(provider, sessionId);
    };
  }

  function pump(provider: string): void {
    const q = queueOf(provider);
    while (q.length && (running.get(provider) ?? 0) < clamp(limit(provider))) {
      q.shift()?.grant();
    }
  }

  return {
    acquire(provider, sessionId, signal) {
      if (signal.aborted) return Promise.reject(signal.reason as Error);
      const q = queueOf(provider);
      if (!q.length && (running.get(provider) ?? 0) < clamp(limit(provider))) {
        const rel = grantTo(provider, sessionId);
        onChange(provider, sessionId);
        return Promise.resolve(rel);
      }
      return new Promise((resolve, reject) => {
        const onAbort = () => {
          const i = q.indexOf(w);
          if (i >= 0) q.splice(i, 1);
          onChange(provider, sessionId);
          reject(signal.reason as Error);
        };
        const w: Waiter = {
          sessionId,
          grant: () => {
            signal.removeEventListener('abort', onAbort);
            resolve(grantTo(provider, sessionId));
            onChange(provider, sessionId);
          },
        };
        q.push(w);
        signal.addEventListener('abort', onAbort, { once: true });
        onChange(provider, sessionId);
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
    holding(sessionId) {
      return holders.has(sessionId);
    },
  };
}

const queues = new WeakMap<KernelRuntime, TurnQueue>();

/** `maxConcurrent` của provider theo Settings (02 §5); vắng = mặc định 2. */
export function providerLimit(rt: KernelRuntime, provider: string): number {
  return clamp(rt.settings.maxConcurrent?.(provider) ?? SCHEDULER_LIMITS.defaultMaxConcurrent);
}

/** Hàng lượt của engine (một cho mỗi runtime); `onChange` chỉ dùng ở lần tạo đầu (engine tạo trước runner). */
export function turnQueueOf(rt: KernelRuntime, onChange?: TurnQueueChange): TurnQueue {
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

/** Event của session cho biết lần chờ 429 trước đó đã kết thúc: bước bắt đầu / kết thúc (rời bước agent, lượt chờ bị
 * huỷ rồi chạy bước khác), lượt agent đã chạy xong, session đổi state. */
const RATE_WAIT_ENDS = `'step_started', 'step_finished', 'agent_turn', 'session_state'`;
const SESSION_RATE_SQL = `SELECT r.payload_json AS payload FROM events r
  WHERE r.type = 'agent_rate_limited' AND r.session_id = ? AND r.ts >= ?
    AND NOT EXISTS (SELECT 1 FROM events e WHERE e.session_id = r.session_id AND e.id > r.id AND e.type IN (${RATE_WAIT_ENDS}))
  ORDER BY r.id DESC LIMIT 1`;

/**
 * Lý do chờ lượt agent của session đang `running` (02 §11, F01 R6, Owner chọn 2026-12-18): đang có lượt chạy → null, kể cả khi reviewer khác
 * của cùng bước còn chờ (T-07-21); đang trong hàng provider →
 * `provider`; đang chờ 429 cho một lượt agent (event `agent_rate_limited` gần nhất của session còn hạn, sau nó chưa có
 * ranh giới bước / lượt xong / đổi state, chưa giữ lượt) → `rate_limited`; không thì null.
 */
export function turnWaitReason(services: KernelServices, rt: KernelRuntime, sessionId: string): QueueReason | null {
  const q = turnQueueOf(rt);
  if (q.holding(sessionId)) return null;
  const w = q.waiting(sessionId);
  if (w) return { kind: 'provider', provider: w.provider, running: q.stats(w.provider).running, max: providerLimit(rt, w.provider) };
  const now = services.now();
  const row = services.db.prepare(SESSION_RATE_SQL).get<{ payload: string }>(sessionId, now - RATE_WINDOW_MS);
  if (!row) return null;
  const p = JSON.parse(row.payload) as { provider?: unknown; retryAt?: unknown };
  return typeof p.provider === 'string' && typeof p.retryAt === 'number' && p.retryAt > now
    ? { kind: 'rate_limited', provider: p.provider, retryAt: p.retryAt }
    : null;
}

/** Chờ tới lượt của `provider` rồi chạy `fn`, nhả lượt khi xong (kể cả lỗi); `provider` null → chạy ngay; huỷ khi đang
 * chờ → null, không chạy. */
export async function withTurn<T>(rt: KernelRuntime, provider: string | null, sessionId: string, signal: AbortSignal, fn: () => Promise<T>): Promise<T | null> {
  let release: () => void = () => {};
  if (provider !== null) {
    try {
      release = await turnQueueOf(rt).acquire(provider, sessionId, signal);
    } catch {
      return null;
    }
  }
  try {
    return await fn();
  } finally {
    release();
  }
}

/** Mốc hết chờ 429 của provider (event `agent_rate_limited` gần nhất còn hiệu lực); null = không chờ. */
export function rateLimitedUntil(services: KernelServices, provider: string): number | null {
  const now = services.now();
  const until = services.db.prepare(RATE_SQL).get<{ until: number | null }>(now - RATE_WINDOW_MS, provider)?.until ?? null;
  return typeof until === 'number' && until > now ? until : null;
}
