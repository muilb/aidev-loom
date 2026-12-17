// @aidev/service-views (usage) — phần `agent_turns` của `usage.report` (F13 R7, T-13-08): tổng theo project / workflow /
// provider / ngày trong khoảng `started_at`, bằng một truy vấn tổng hợp SQL (không quét event, index `agent_turns_started`).
// Phần Jev (bảng `decisions`) và cột Memory (F15 R47–R48) là T-13-09; T-13-09 dựng đủ `UsageReport` và đăng ký query.
import type { ApiParsedInput, UsageGroupBy, UsageRow } from '@aidev/contracts';
import type { KernelServices } from '@aidev/kernel';

/** Trần số nhóm trả về (INV-11, `UsageReportSchema.rows`). Tổng (`total`) luôn tính trên mọi lượt trong khoảng. */
export const USAGE_ROWS_MAX = 500;

/**
 * Khoá nhóm:
 * - `project`: id project; session không thuộc project → `''`;
 * - `workflow`: id workflow trong snapshot của session; thiếu → `''`;
 * - `provider`: `agent_turns.provider`;
 * - `day`: `YYYY-MM-DD` theo giờ địa phương của máy chạy engine (app desktop, cùng máy với người dùng).
 */
const KEY_SQL: Record<UsageGroupBy, string> = {
  project: "COALESCE(s.project_id, '')",
  workflow: "COALESCE(json_extract(w.workflow_json, '$.workflow.id'), '')",
  provider: 't.provider',
  day: "strftime('%Y-%m-%d', t.started_at / 1000, 'unixepoch', 'localtime')",
};

/**
 * Cột tổng hợp. Token tính budget làm tròn **từng lượt** như lõi cộng usage session (`budgetTokens`, 02 §14.2:
 * `input − 0,9 × cacheRead + output`); ROUND của SQLite (cộng 0,5 rồi cắt) cho cùng kết quả với `Math.round` khi giá trị
 * không âm. Token thiếu (lượt lỗi) tính 0. `costUsd` chỉ cộng lượt có số; `turnsWithoutCost` đếm lượt `NULL`.
 */
const AGG_SQL = `COUNT(*) AS turns,
  TOTAL(ROUND(COALESCE(t.input_tokens, 0) - 0.9 * COALESCE(t.cache_read, 0) + COALESCE(t.output_tokens, 0))) AS budgetTokens,
  TOTAL(t.input_tokens) AS input, TOTAL(t.output_tokens) AS output,
  TOTAL(t.cache_read) AS cacheRead, TOTAL(t.cache_write) AS cacheWrite,
  SUM(t.cost_usd_estimate) AS costUsd, COUNT(*) - COUNT(t.cost_usd_estimate) AS turnsWithoutCost`;

const FROM_SQL = `FROM agent_turns t
  JOIN step_runs sr ON sr.id = t.step_run_id
  JOIN sessions s ON s.id = sr.session_id
  JOIN workflow_snapshots w ON w.hash = s.workflow_snapshot
  WHERE t.started_at >= ? AND t.started_at <= ?`;

interface AggRow {
  key: string;
  turns: number;
  budgetTokens: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  costUsd: number | null;
  turnsWithoutCost: number;
}

const whole = (n: number) => Math.max(0, Math.round(n));
function rowOf(r: AggRow): UsageRow {
  return {
    key: r.key.slice(0, 200),
    turns: r.turns,
    budgetTokens: whole(r.budgetTokens),
    input: whole(r.input),
    output: whole(r.output),
    cacheRead: whole(r.cacheRead),
    cacheWrite: whole(r.cacheWrite),
    costUsd: r.costUsd === null ? null : Math.max(0, r.costUsd),
    turnsWithoutCost: r.turnsWithoutCost,
  };
}

/**
 * Phần `agent_turns` của báo cáo usage (F13 R7): `rows` ≤ 500 nhóm — theo ngày tăng dần, các nhóm khác theo token tính
 * budget giảm dần rồi khoá; `total` gộp mọi lượt trong khoảng (kể cả nhóm bị cắt khi quá 500), khoá `''`.
 */
export function usageTurns(services: KernelServices, input: ApiParsedInput<'usage.report'>): { rows: UsageRow[]; total: UsageRow } {
  const { from, to } = input.range;
  const order = input.groupBy === 'day' ? 'key ASC' : 'budgetTokens DESC, key ASC';
  const rows = services.db
    .prepare(`SELECT ${KEY_SQL[input.groupBy]} AS key, ${AGG_SQL} ${FROM_SQL} GROUP BY 1 ORDER BY ${order} LIMIT ?`)
    .all<AggRow>(from, to, USAGE_ROWS_MAX);
  const total = services.db.prepare(`SELECT '' AS key, ${AGG_SQL} ${FROM_SQL}`).get<AggRow>(from, to);
  return {
    rows: rows.map(rowOf),
    total: rowOf(total ?? { key: '', turns: 0, budgetTokens: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: null, turnsWithoutCost: 0 }),
  };
}
