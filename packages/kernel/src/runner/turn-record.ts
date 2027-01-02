// Nơi duy nhất ghi một lượt agent vào DB (02 §10.1): `agent_turns` + usage của session + event `agent_turn`, trong transaction
// của người gọi (INV-03). Gateway gọi khi lượt kết thúc; `recover` gọi cho lượt bị ngắt khi engine chết (`lost-turn.ts`).
import { type AgentChoice, type AgentEvent, cachePercent, type Db, type SessionUsage, type TurnUsage } from '@aidev/contracts';
import type { Emit } from '@aidev/event-log';
import type { KernelServices } from '../services.ts';
import { newId } from '../session/ids.ts';
import { requireSessionRow, ZERO_SESSION_USAGE } from '../session/repo.ts';
import type { AgentTurnResult } from './step-type.ts';
import { addUsage } from './turn-usage.ts';

export interface TurnRecord {
  sessionId: string;
  stepRunId: string;
  /** Số thứ tự lượt trong step run (`nextTurn` lúc mở lượt). */
  turn: number;
  role: string;
  agent: AgentChoice;
  sdkSessionId: string | null;
  usage: Pick<TurnUsage, 'total' | 'costUsd'>;
  compactions: number;
  /** Tương đối với `<AIDEV_HOME>`. */
  transcriptPath: string;
  startedAt: number;
  endedAt: number;
  /** null = lượt xong. */
  errorCode: Extract<AgentTurnResult, { ok: false }>['code'] | null;
}

/** Mã phiên phía hãng mà lượt đã mở, cả khi lượt hỏng (F06 R17); hãng chưa báo → null. */
export function openedSession(events: readonly AgentEvent[]): string | null {
  return events.findLast((e) => e.type === 'provider_session' || e.type === 'done')?.sdkSessionId ?? null;
}

/** Số thứ tự của lượt kế tiếp trong step run = số lượt đã ghi + 1; tệp transcript của lượt mang số này. */
export function nextTurn(db: Db, stepRunId: string): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM agent_turns WHERE step_run_id = ?').get<{ n: number }>(stepRunId)?.n ?? 0) + 1;
}

export function recordTurn(services: KernelServices, emit: Emit, r: TurnRecord): void {
  const { db } = services;
  const now = services.now();
  const { total: u, costUsd } = r.usage;
  db.prepare(
    `INSERT INTO agent_turns (id, step_run_id, provider, model, sdk_session_id, input_tokens, output_tokens, cache_read, cache_write,
       cost_usd_estimate, compactions, transcript_path, started_at, ended_at, error_code) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    newId(now), r.stepRunId, r.agent.provider, r.agent.model, r.sdkSessionId, u.input, u.output, u.cacheRead, u.cacheWrite,
    costUsd ?? null, r.compactions, r.transcriptPath, r.startedAt, r.endedAt, r.errorCode,
  );
  const row = requireSessionRow(db, r.sessionId);
  const next = addUsage(row.usageJson ? (JSON.parse(row.usageJson) as SessionUsage) : ZERO_SESSION_USAGE, u, costUsd, r.endedAt - r.startedAt);
  db.prepare('UPDATE sessions SET usage_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(next), now, r.sessionId);
  emit({
    type: 'agent_turn', actor: `agent:${r.role}`, sessionId: r.sessionId,
    payload: {
      stepRunId: r.stepRunId, turn: r.turn, provider: r.agent.provider, model: r.agent.model, ok: r.errorCode === null,
      ...(r.errorCode === null ? {} : { errorCode: r.errorCode }),
      inputTokens: u.input, outputTokens: u.output, cacheReadTokens: u.cacheRead, cacheWriteTokens: u.cacheWrite,
      cachePercent: cachePercent(u),
      ...(costUsd !== undefined ? { costUsd } : {}),
    },
  });
}
