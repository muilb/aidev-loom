// Usage của lượt agent (02 §5, §14.2): cộng vào session, "cache N %", mốc của phiên SDK tiếp từ step run trước.
import { type AgentEvent, budgetTokens, type Db, type SessionUsage, turnUsage, type TurnUsage, type UsageBaseline } from '@aidev/contracts';

export function addUsage(u: SessionUsage, t: TurnUsage['total'], costUsd: number | undefined, ms: number): SessionUsage {
  const cost = u.costUsd === undefined && costUsd === undefined ? undefined : (u.costUsd ?? 0) + (costUsd ?? 0);
  return {
    ...u, // giữ phần không thuộc lượt agent: `decision` (F14 R19), `memory`
    tokens: u.tokens + budgetTokens(t),
    turns: u.turns + 1,
    minutes: u.minutes + ms / 60_000,
    inputTokens: u.inputTokens + t.input,
    outputTokens: u.outputTokens + t.output,
    cacheReadTokens: u.cacheReadTokens + t.cacheRead,
    cacheWriteTokens: u.cacheWriteTokens + t.cacheWrite,
    ...(cost !== undefined ? { costUsd: cost } : {}),
  };
}

/** Usage của lượt không dùng được `session_total` (02 §5): tổng các `call`, không có chi phí. */
export function callUsage(events: readonly AgentEvent[]): TurnUsage {
  return turnUsage(events.filter((e) => !(e.type === 'usage' && e.scope === 'session_total')));
}

/** "cache N %" của thẻ lượt (F06 R14): `cacheRead / input` (`input` đã gồm cache, 02 §5); lượt không có input → null. */
export function cachePercent(u: Pick<TurnUsage['total'], 'input' | 'cacheRead'>): number | null {
  return u.input > 0 ? Math.round((u.cacheRead / u.input) * 100) : null;
}

const BASELINE_SQL = `SELECT COALESCE(SUM(t.input_tokens), 0) AS input, COALESCE(SUM(t.output_tokens), 0) AS output,
    COALESCE(SUM(t.cache_read), 0) AS cacheRead, COALESCE(SUM(t.cache_write), 0) AS cacheWrite, SUM(t.cost_usd_estimate) AS cost
  FROM agent_turns t JOIN step_runs r ON r.id = t.step_run_id
  WHERE r.session_id = ? AND r.step_id = ? AND t.provider = ? AND t.sdk_session_id = ? AND t.error_code IS NULL`;

/**
 * Mốc của phiên SDK = tổng các lượt xong của phiên đó (mỗi lượt = `session_total` − mốc trước nó). Lượt lỗi không tính: như
 * trong một step run, mốc chỉ đổi khi lượt xong.
 */
export function sessionBaseline(db: Db, at: { sessionId: string; stepId: string }, provider: string, sdkSessionId: string): UsageBaseline {
  const { cost, ...sum } = db.prepare(BASELINE_SQL).get<UsageBaseline & { cost: number | null }>(at.sessionId, at.stepId, provider, sdkSessionId) as UsageBaseline & { cost: number | null };
  return { ...sum, ...(cost === null ? {} : { costUsd: cost }) };
}
