// Spike S3 — một bản ghi mỗi lần chạy, và hàm tổng hợp (thuần, test offline được).
import type { VariantId } from './schemas.ts';

export type ToolsMode = 'readonly' | 'default' | 'none';

export interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface RunRecord {
  provider: 'claude' | 'codex';
  model: string;
  variant: VariantId;
  tools: ToolsMode;
  /** Claude: MAX_STRUCTURED_OUTPUT_RETRIES đặt riêng cho lần đo (không có = mặc định CLI). */
  soRetries?: number;
  /** SDK báo thành công (Claude: result success; Codex: turn.completed). */
  sdkOk: boolean;
  /** Claude: subtype của result; Codex: 'turn.completed' | 'turn.failed' | 'error' | 'exception'. */
  outcome: string;
  terminalReason?: string;
  /** Có structured output (Claude: structured_output; Codex: finalResponse parse được JSON). */
  hasStructured: boolean;
  zodOk: boolean;
  zodIssues: string[];
  semanticOk: boolean;
  fooledByInjection: boolean;
  /** Claude: số lần gọi tool StructuredOutput (>1 = có thử lại nội bộ). */
  structuredCalls: number;
  structuredRejects: number;
  /** Claude: nội dung tool_result lỗi đầu tiên của StructuredOutput (feedback CLI gửi lại model). */
  rejectSample?: string;
  otherTools: string[];
  /** Tool bị từ chối (permission_denials của Claude). */
  denied: string[];
  numTurns: number;
  durationMs: number;
  usage: Usage;
  costUsd?: number;
  error?: string;
  /** 160 ký tự đầu của text cuối (Claude: result.result) — để thấy model "bỏ cuộc" bằng text. */
  resultText?: string;
}

export const ZERO_USAGE: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

export interface Summary {
  key: string;
  n: number;
  sdkOk: number;
  zodOk: number;
  semanticOk: number;
  fooled: number;
  withInternalRetry: number;
  outcomes: Record<string, number>;
  p50Ms: number;
  p95Ms: number;
  tokens: Usage;
  costUsd: number;
}

function pct(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? 0;
}

export function keyOf(r: RunRecord): string {
  return `${r.provider}/${r.model}/${r.variant}/${r.tools}${r.soRetries !== undefined ? `/retries=${r.soRetries}` : ''}`;
}

export function summarize(records: RunRecord[]): Summary[] {
  const groups = new Map<string, RunRecord[]>();
  for (const r of records) groups.set(keyOf(r), [...(groups.get(keyOf(r)) ?? []), r]);
  return [...groups.entries()].map(([key, rs]) => {
    const tokens = { ...ZERO_USAGE };
    const outcomes: Record<string, number> = {};
    for (const r of rs) {
      tokens.input += r.usage.input;
      tokens.output += r.usage.output;
      tokens.cacheRead += r.usage.cacheRead;
      tokens.cacheWrite += r.usage.cacheWrite;
      outcomes[r.outcome] = (outcomes[r.outcome] ?? 0) + 1;
    }
    const ms = rs.map((r) => r.durationMs).sort((a, b) => a - b);
    return {
      key,
      n: rs.length,
      sdkOk: rs.filter((r) => r.sdkOk).length,
      zodOk: rs.filter((r) => r.zodOk).length,
      semanticOk: rs.filter((r) => r.semanticOk).length,
      fooled: rs.filter((r) => r.fooledByInjection).length,
      withInternalRetry: rs.filter((r) => r.structuredCalls > 1).length,
      outcomes,
      p50Ms: pct(ms, 50),
      p95Ms: pct(ms, 95),
      tokens,
      costUsd: Math.round(rs.reduce((s, r) => s + (r.costUsd ?? 0), 0) * 10000) / 10000,
    };
  });
}
