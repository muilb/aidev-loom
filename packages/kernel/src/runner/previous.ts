// Phiên SDK của lần chạy trước CÙNG bước (`continue_session`, F06 R15; T-06-22). Lõi chỉ đọc dữ liệu đã ghi; `steps/agent`
// quyết định tiếp phiên hay bàn giao và dựng gói bàn giao.
import type { AgentChoice, Db, Finding, ModelInfo } from '@aidev/contracts';
import type { KernelRuntime } from '../session/runtime.ts';
import type { StepRunRow } from './step-runs.ts';
import type { PreviousRun } from './step-type.ts';

const RUNS = 'r.session_id = ? AND r.step_id = ? AND r.id < ?';
const LAST_TURN_SQL = `SELECT t.provider AS provider, t.sdk_session_id AS sdk
  FROM agent_turns t JOIN step_runs r ON r.id = t.step_run_id WHERE ${RUNS} AND t.sdk_session_id IS NOT NULL AND t.error_code IS NULL
  ORDER BY t.id DESC LIMIT 1`;
const LAST_OUTPUT_SQL = `SELECT r.id AS id, r.output_json AS o FROM step_runs r
  WHERE ${RUNS} AND json_extract(r.output_json, '$.finalText') IS NOT NULL ORDER BY r.id DESC LIMIT 1`;
const LAST_RUN_SQL = `SELECT MAX(r.id) AS id FROM step_runs r WHERE ${RUNS} AND r.state <> 'skipped'`;
const OPEN_FINDINGS_SQL = `SELECT file, line, severity, message, source FROM findings WHERE session_id = ? AND state IN ('open', 'reopened')
  ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'major' THEN 1 WHEN 'minor' THEN 2 ELSE 3 END, id LIMIT 200`;

/**
 * Lượt xong gần nhất của bước ở các step run trước (chưa có → null), kèm kết quả gần nhất đã ghi. Phiên của lượt lỗi chỉ ghi
 * để dọn (F06 R17), không tiếp tục. `contextTokens` chỉ khi step run ngay trước kết thúc
 * và ghi được output: lần chạy bị ngắt, lỗi giữa chừng → không biết phiên đã dài tới đâu.
 */
export async function previousRun(db: Db, rt: Pick<KernelRuntime, 'providers'>, sr: StepRunRow, agent: AgentChoice): Promise<PreviousRun | null> {
  const at = [sr.sessionId, sr.stepId, sr.id] as const;
  const turn = db.prepare(LAST_TURN_SQL).get<{ provider: string; sdk: string }>(...at);
  if (!turn) return null;
  const done = db.prepare(LAST_OUTPUT_SQL).get<{ id: string; o: string }>(...at);
  const out = (done ? JSON.parse(done.o) : {}) as { contextTokens?: unknown; finalText?: unknown; filesChanged?: unknown };
  const last = db.prepare(LAST_RUN_SQL).get<{ id: string }>(...at)?.id;
  const known = done?.id === last && typeof out.contextTokens === 'number';
  const contextWindow = (await rt.providers.findModel(agent.provider, agent.model))?.capabilities.contextTokens;
  return {
    sdkSessionId: turn.sdk, sameProvider: turn.provider === agent.provider,
    ...(known ? { contextTokens: out.contextTokens as number } : {}), ...(contextWindow === undefined ? {} : { contextWindow }),
    finalText: typeof out.finalText === 'string' ? out.finalText : null,
    filesChanged: Array.isArray(out.filesChanged) ? out.filesChanged.filter((f) => typeof f === 'string') : [],
    findings: db.prepare(OPEN_FINDINGS_SQL).all<Finding>(sr.sessionId),
  };
}

/** Model của bước theo agent đã chọn (`ctx.agents.model`, F15 R46); không có trong `listModels()` → chỉ có id, coi như không biết năng lực. */
export async function stepModel(rt: Pick<KernelRuntime, 'providers'>, agent: AgentChoice | null): Promise<ModelInfo | null> {
  if (!agent) return null;
  return (await rt.providers.findModel(agent.provider, agent.model)) ?? { id: agent.model, family: agent.model, capabilities: { structuredOutput: false, effort: [] }, costTier: 'mid' };
}
