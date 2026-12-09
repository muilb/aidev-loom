// Usage của một lượt Claude (02 §5) — đo thật ở S9:
// - message stream lặp `message.id`, `usage` trên các bản lặp chưa chốt → mỗi id giữ bản MỚI NHẤT, cộng một lần;
//   phát dần phần tăng dưới dạng `usage {scope: 'call'}` để kernel ép budget giữa lượt (INV-09);
// - cuối lượt: đúng một `usage {scope: 'session_total'}` từ `result.modelUsage` = tổng CỘNG DỒN của phiên SDK
//   (gồm lời gọi phụ như nén). Kernel trừ mốc theo `sdkSessionId` (`turnUsage` trong contracts); provider không giữ
//   trạng thái giữa các lượt.
import { ZERO_USAGE, type Usage4, type UsageBaseline, type UsageEvent } from '@aidev/contracts';

export type { Usage4 };

export interface UsageTracker {
  /** message.id → usage mới nhất của message đó. */
  byId: Map<string, Usage4>;
  /** Tổng `call` đã phát. */
  sent: Usage4;
  emitted: boolean;
  /** `result.modelUsage` cộng mọi model (cộng dồn cả phiên), kèm `costUSD` cộng dồn (đo thật 2026-12-09). */
  session?: UsageBaseline;
  /** `result.usage` (chỉ vòng chính của lượt) — dùng khi không có modelUsage. */
  resultUsage?: Usage4;
}

export function newUsageTracker(): UsageTracker {
  return { byId: new Map(), sent: { ...ZERO_USAGE }, emitted: false };
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0;
}

/** Usage Anthropic → quy ước contract: `input` gồm cả phần cache đọc / ghi (Anthropic báo riêng). */
export function toUsage4(u: unknown): Usage4 {
  const r = (u ?? {}) as Record<string, unknown>;
  const cacheRead = num(r['cache_read_input_tokens']);
  const cacheWrite = num(r['cache_creation_input_tokens']);
  return { input: num(r['input_tokens']) + cacheRead + cacheWrite, output: num(r['output_tokens']), cacheRead, cacheWrite };
}

/** Cộng `result.modelUsage` của mọi model; `costUsd` chỉ có khi ít nhất một model báo `costUSD`. */
export function fromModelUsage(mu: unknown): UsageBaseline | undefined {
  if (!mu || typeof mu !== 'object' || Object.keys(mu).length === 0) return undefined;
  const sum: UsageBaseline = { ...ZERO_USAGE };
  let cost: number | undefined;
  for (const v of Object.values(mu as Record<string, Record<string, unknown>>)) {
    const cr = num(v['cacheReadInputTokens']);
    const cw = num(v['cacheCreationInputTokens']);
    sum.input += num(v['inputTokens']) + cr + cw;
    sum.output += num(v['outputTokens']);
    sum.cacheRead += cr;
    sum.cacheWrite += cw;
    const c = v['costUSD'];
    if (typeof c === 'number' && Number.isFinite(c) && c >= 0) cost = (cost ?? 0) + c;
  }
  return cost !== undefined ? { ...sum, costUsd: cost } : sum;
}

function add(a: Usage4, b: Usage4): Usage4 {
  return { input: a.input + b.input, output: a.output + b.output, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite };
}

function dedupTotal(t: UsageTracker): Usage4 {
  let sum = { ...ZERO_USAGE };
  for (const u of t.byId.values()) sum = add(sum, u);
  return sum;
}

/** Phần tăng so với đã phát (scope `call`); undefined nếu không tăng và không bắt buộc. */
function callDelta(t: UsageTracker, target: Usage4, force: boolean): UsageEvent | undefined {
  const d = {
    input: Math.max(0, target.input - t.sent.input),
    output: Math.max(0, target.output - t.sent.output),
    cacheRead: Math.max(0, target.cacheRead - t.sent.cacheRead),
    cacheWrite: Math.max(0, target.cacheWrite - t.sent.cacheWrite),
  };
  d.cacheRead = Math.min(d.cacheRead, d.input);
  d.cacheWrite = Math.min(d.cacheWrite, d.input - d.cacheRead);
  if (!force && d.input + d.output === 0) return undefined;
  t.sent = add(t.sent, d);
  t.emitted = true;
  return { type: 'usage', scope: 'call', ...d };
}

/** Sau mỗi assistant message: phát phần tăng (nếu có). */
export function progressUsage(t: UsageTracker): UsageEvent | undefined {
  return callDelta(t, dedupTotal(t), false);
}

/**
 * Cuối lượt:
 * - có `modelUsage` → chốt phần `call` còn thiếu theo `result.usage`, rồi phát `session_total`;
 * - không có (lượt lỗi, không có result) → chỉ phát `call` (ít nhất một event mỗi lượt, 02 §5).
 */
export function finalUsage(t: UsageTracker): UsageEvent[] {
  const dedup = dedupTotal(t);
  const target = t.resultUsage
    ? t.byId.size === 0
      ? t.resultUsage
      : { ...dedup, output: Math.max(dedup.output, t.resultUsage.output) }
    : dedup;
  const out: UsageEvent[] = [];
  const call = callDelta(t, target, !t.emitted && !t.session);
  if (call) out.push(call);
  if (t.session) out.push({ type: 'usage', scope: 'session_total', ...t.session });
  return out;
}
