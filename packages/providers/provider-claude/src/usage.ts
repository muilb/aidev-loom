// Usage của một lượt Claude (02 §5, F06 R4) — đo thật ở S9:
// - message stream lặp `message.id`, `usage` trên các bản lặp chưa chốt → mỗi id giữ bản MỚI NHẤT, cộng một lần;
// - `result.usage` chỉ có vòng chính; `result.modelUsage` gồm cả lời gọi phụ (~1,2k token input mỗi lượt ở 0.3.337)
//   nhưng CỘNG DỒN qua resume → chỉ dùng khi lượt không resume (xem đề xuất đổi spec S9).
// Phát dần: một event `usage` mỗi khi tổng tăng (F06 R4 "gửi usage sau mỗi message"), event cuối chốt phần còn lại.
import type { UsageEvent } from '@aidev/contracts';

export interface Usage4 {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

const ZERO: Usage4 = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

export interface UsageTracker {
  /** message.id → usage mới nhất của message đó. */
  byId: Map<string, Usage4>;
  /** Tổng đã phát ra qua các event `usage`. */
  sent: Usage4;
  emitted: boolean;
  resultUsage?: Usage4;
  modelUsage?: Usage4;
  /** Lượt resume: modelUsage cộng dồn cả phiên cũ → không dùng. */
  resumed: boolean;
}

export function newUsageTracker(resumed: boolean): UsageTracker {
  return { byId: new Map(), sent: { ...ZERO }, emitted: false, resumed };
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0;
}

/** Usage Anthropic → quy ước contract: `input` gồm cả phần cache đọc / ghi. */
export function toUsage4(u: unknown): Usage4 {
  const r = (u ?? {}) as Record<string, unknown>;
  const cacheRead = num(r['cache_read_input_tokens']);
  const cacheWrite = num(r['cache_creation_input_tokens']);
  return { input: num(r['input_tokens']) + cacheRead + cacheWrite, output: num(r['output_tokens']), cacheRead, cacheWrite };
}

/** Cộng `result.modelUsage` của mọi model. */
export function fromModelUsage(mu: unknown): Usage4 | undefined {
  if (!mu || typeof mu !== 'object') return undefined;
  const sum = { ...ZERO };
  for (const v of Object.values(mu as Record<string, Record<string, unknown>>)) {
    const cr = num(v['cacheReadInputTokens']);
    const cw = num(v['cacheCreationInputTokens']);
    sum.input += num(v['inputTokens']) + cr + cw;
    sum.output += num(v['outputTokens']);
    sum.cacheRead += cr;
    sum.cacheWrite += cw;
  }
  return sum;
}

function add(a: Usage4, b: Usage4): Usage4 {
  return { input: a.input + b.input, output: a.output + b.output, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite };
}

function dedupTotal(t: UsageTracker): Usage4 {
  let sum = { ...ZERO };
  for (const u of t.byId.values()) sum = add(sum, u);
  return sum;
}

/** Phần tăng so với đã phát; undefined nếu không tăng. */
function delta(t: UsageTracker, target: Usage4, force: boolean): UsageEvent | undefined {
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
  return { type: 'usage', ...d };
}

/** Sau mỗi assistant message: phát phần tăng (nếu có). */
export function progressUsage(t: UsageTracker): UsageEvent | undefined {
  return delta(t, dedupTotal(t), false);
}

/** Cuối lượt: chốt theo modelUsage (lượt mới) hoặc result.usage; luôn phát ít nhất một event mỗi lượt. */
export function finalUsage(t: UsageTracker): UsageEvent | undefined {
  const dedup = dedupTotal(t);
  let target = dedup;
  if (t.resultUsage) target = t.byId.size === 0 ? t.resultUsage : { ...dedup, output: Math.max(dedup.output, t.resultUsage.output) };
  const mu = t.modelUsage;
  if (mu && !t.resumed && mu.input + mu.output >= target.input + target.output) target = mu;
  return delta(t, target, !t.emitted);
}
