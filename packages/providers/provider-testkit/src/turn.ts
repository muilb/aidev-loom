// Chạy một lượt và kiểm chuỗi event theo contract 02 §5 — dùng chung cho mọi provider.
import assert from 'node:assert/strict';
import {
  AgentEventSchema,
  RETRYABLE_ERROR_CODES,
  type AgentEvent,
  type AgentProvider,
  type AgentRunInput,
  type UsageEvent,
} from '@aidev/contracts';

export interface TurnResult {
  events: AgentEvent[];
  /** Thời gian từ lúc gọi abort tới lúc lượt kết thúc (ms); undefined nếu không abort. */
  abortToEndMs?: number;
}

export interface RunTurnOptions {
  /** Abort sau N ms kể từ lúc bắt đầu. */
  abortAfterMs?: number;
  /** Abort ngay khi nhận event đầu tiên. */
  abortOnFirstEvent?: boolean;
  /** Abort trước khi gọi run. */
  preAborted?: boolean;
  /** Lưới an toàn: lượt không kết thúc sau N ms → test fail (mặc định 60 s). */
  guardMs?: number;
}

/** Chạy một lượt, thu mọi event. Không nuốt lỗi ném ra từ provider (vi phạm contract → test fail). */
export async function runTurn(
  provider: AgentProvider,
  input: Omit<AgentRunInput, 'signal'>,
  opts: RunTurnOptions = {},
): Promise<TurnResult> {
  const ac = new AbortController();
  let abortedAt: number | undefined;
  const abort = () => {
    if (abortedAt === undefined) {
      abortedAt = Date.now();
      ac.abort(new Error('aborted by test'));
    }
  };
  if (opts.preAborted) abort();
  const timer = opts.abortAfterMs !== undefined ? setTimeout(abort, opts.abortAfterMs) : undefined;
  const events: AgentEvent[] = [];
  const consume = (async () => {
    for await (const e of provider.run({ ...input, signal: ac.signal })) {
      events.push(e);
      if (opts.abortOnFirstEvent) abort();
    }
  })();
  let guard: ReturnType<typeof setTimeout> | undefined;
  const guardMs = opts.guardMs ?? 60_000;
  const timeout = new Promise<never>((_, reject) => {
    guard = setTimeout(() => reject(new Error(`lượt không kết thúc sau ${guardMs} ms`)), guardMs);
  });
  try {
    await Promise.race([consume, timeout]);
  } finally {
    clearTimeout(timer);
    clearTimeout(guard);
  }
  return { events, ...(abortedAt !== undefined ? { abortToEndMs: Date.now() - abortedAt } : {}) };
}

/** Tổng usage của lượt (cộng mọi event `usage`). */
export function totalUsage(events: readonly AgentEvent[]): Omit<UsageEvent, 'type'> {
  const sum = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  for (const e of events) {
    if (e.type !== 'usage') continue;
    sum.input += e.input;
    sum.output += e.output;
    sum.cacheRead += e.cacheRead;
    sum.cacheWrite += e.cacheWrite;
  }
  return sum;
}

export function terminalOf(events: readonly AgentEvent[]): AgentEvent | undefined {
  const last = events.at(-1);
  return last && (last.type === 'done' || last.type === 'error') ? last : undefined;
}

/**
 * Bất biến của một lượt (02 §5, 01 §3.3):
 * - mọi event đúng schema; đúng MỘT event kết thúc (`done` | `error`) và nó đứng cuối;
 * - ít nhất một `usage`; `cacheRead + cacheWrite ≤ input` (quy ước: `input` gồm phần cache);
 * - `tool_result` / `tool_blocked` trỏ tới một `tool_call` đã phát;
 * - `retryable` khớp mã lỗi; không event nào chứa `secret` (nếu có).
 */
export function assertTurnInvariants(events: readonly AgentEvent[], secret?: string): void {
  assert.ok(events.length > 0, 'lượt không phát event nào');
  events.forEach((e, i) => {
    const r = AgentEventSchema.safeParse(e);
    assert.ok(r.success, `event #${i} sai schema: ${JSON.stringify(e)}`);
  });
  const terminals = events.filter((e) => e.type === 'done' || e.type === 'error');
  assert.equal(terminals.length, 1, `cần đúng 1 event kết thúc, có ${terminals.length}`);
  assert.ok(terminalOf(events), 'event kết thúc phải đứng cuối');
  const usages = events.filter((e): e is UsageEvent => e.type === 'usage');
  assert.ok(usages.length >= 1, 'provider phải phát usage ít nhất một lần mỗi lượt');
  for (const u of usages) assert.ok(u.cacheRead + u.cacheWrite <= u.input, `usage: cache vượt input ${JSON.stringify(u)}`);
  const calls = new Set<string>();
  for (const e of events) {
    if (e.type === 'tool_call') calls.add(e.id);
    if (e.type === 'tool_result' || e.type === 'tool_blocked') assert.ok(calls.has(e.id), `${e.type} ${e.id} không có tool_call trước`);
    if (e.type === 'error') assert.equal(e.retryable, RETRYABLE_ERROR_CODES.includes(e.code), `retryable sai cho ${e.code}`);
    if (e.type === 'done') assert.ok(e.sdkSessionId.length > 0, 'done thiếu sdkSessionId');
  }
  if (secret) assert.ok(!JSON.stringify(events).includes(secret), 'secret lọt ra event (02 §5: phải che)');
}
