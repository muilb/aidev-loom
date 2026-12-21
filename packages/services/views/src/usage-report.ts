// @aidev/service-views (usage) — `usage.report` (F13 R7): phần `agent_turns` (T-13-08) tổng theo project / workflow /
// provider / ngày trong khoảng `started_at`, phần Jev từ `decisions` và cột Memory (F15 R47–R48) trong cùng khoảng
// (T-13-09). Mỗi phần là truy vấn tổng hợp SQL (không quét event), trả ≤ 500 dòng (INV-11).
import {
  DECISION_SOURCES, DecisionPointSchema,
  type ApiOutput, type ApiParsedInput, type DecisionSource, type UsageGroupBy, type UsageReport, type UsageRow,
} from '@aidev/contracts';
import type { KernelRouter, KernelServices } from '@aidev/kernel';

/** Trần số nhóm trả về (INV-11, `UsageReportSchema.rows`). Tổng (`total`) luôn tính trên mọi lượt trong khoảng. */
export const USAGE_ROWS_MAX = 500;

/**
 * Khoá nhóm:
 * - `project`: id project; session không thuộc project → `''`;
 * - `workflow`: `<nguồn>:<id>` theo snapshot của session (`built-in:feature`, `user:feature`); workflow của project thêm id
 *   project (`project:<projectId>:<id>`) vì hai project có thể có workflow trùng id mà khác nội dung; thiếu id → `''`;
 * - `provider`: `agent_turns.provider`;
 * - `day`: `YYYY-MM-DD` theo giờ địa phương của máy chạy engine (app desktop, cùng máy với người dùng).
 */
const KEY_SQL: Record<UsageGroupBy, string> = {
  project: "COALESCE(s.project_id, '')",
  workflow: `CASE WHEN json_extract(w.workflow_json, '$.workflow.id') IS NULL THEN ''
    WHEN json_extract(w.workflow_json, '$.source') = 'project'
      THEN 'project:' || COALESCE(s.project_id, '') || ':' || json_extract(w.workflow_json, '$.workflow.id')
    ELSE COALESCE(json_extract(w.workflow_json, '$.source'), '') || ':' || json_extract(w.workflow_json, '$.workflow.id') END`,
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
 * budget giảm dần rồi khoá; `total` gộp mọi lượt trong khoảng (kể cả nhóm bị cắt khi quá 500), khoá `''`. Contract không
 * có cờ "đã cắt": bên đọc biết có nhóm bị cắt khi `rows.length === 500` và tổng `turns` của các dòng nhỏ hơn `total.turns`.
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

// ───────────────────────── Jev ─────────────────────────

type JevPoint = UsageReport['jev']['byPoint'][number];

/**
 * Phần Jev (F13 R7): mỗi điểm quyết định có `decisions` trong khoảng `created_at` — số lần gọi Decider (mọi nguồn), token
 * vào, số lần theo nguồn, độ trễ p50 / p95 (hạng gần nhất `⌈p·n⌉` trên các bản ghi có `latency_ms`, tức có gọi provider;
 * không có → `null`). ≤ 500 điểm, nhiều lần gọi trước. Phân vị tính trong SQL bằng hàm cửa sổ, chỉ trả hai giá trị mỗi điểm.
 */
const JEV_SQL = `WITH d AS (SELECT point, source, input_tokens, latency_ms FROM decisions WHERE created_at >= ? AND created_at <= ?),
  ranked AS (SELECT point, latency_ms, ROW_NUMBER() OVER (PARTITION BY point ORDER BY latency_ms) AS rn,
    COUNT(*) OVER (PARTITION BY point) AS n FROM d WHERE latency_ms IS NOT NULL),
  pct AS (SELECT point, MAX(CASE WHEN rn = (50 * n + 99) / 100 THEN latency_ms END) AS p50,
    MAX(CASE WHEN rn = (95 * n + 99) / 100 THEN latency_ms END) AS p95 FROM ranked GROUP BY point)
  SELECT d.point AS point, COUNT(*) AS calls, TOTAL(d.input_tokens) AS inputTokens,
    ${DECISION_SOURCES.map((src) => `SUM(d.source = '${src}') AS "${src}"`).join(', ')},
    pct.p50 AS p50, pct.p95 AS p95
  FROM d LEFT JOIN pct ON pct.point = d.point GROUP BY d.point ORDER BY calls DESC, d.point ASC LIMIT ?`;

type JevRow = { point: string; calls: number; inputTokens: number; p50: number | null; p95: number | null } & Record<DecisionSource, number>;

export function usageJev(services: KernelServices, from: number, to: number): JevPoint[] {
  const out: JevPoint[] = [];
  for (const r of services.db.prepare(JEV_SQL).all<JevRow>(from, to, USAGE_ROWS_MAX)) {
    const point = DecisionPointSchema.safeParse(r.point);
    if (!point.success) continue; // điểm không hợp lệ không đến được từ Decider; bỏ để cả báo cáo vẫn đọc được
    out.push({
      point: point.data,
      calls: r.calls,
      inputTokens: whole(r.inputTokens),
      sources: Object.fromEntries(DECISION_SOURCES.map((src) => [src, r[src]])) as JevPoint['sources'],
      p50Ms: r.p50 === null ? null : whole(r.p50),
      p95Ms: r.p95 === null ? null : whole(r.p95),
    });
  }
  return out;
}

// ───────────────────────── Memory ─────────────────────────

/**
 * Cột Memory (F15 R47–R48) trong khoảng: `injectTokensEst` / `readTokensEst` = tổng `tokens_est` của `memory_usage`
 * `kind: injected` / `read` (ước lượng; bỏ bản ghi `mode: shadow` vì shadow không chèn, không tốn token);
 * `decisionTokens` = token vào + ra của `decisions` điểm `memory.*` (chính xác); `consolidateTokens` = 0 ở Phase 2 (chưa
 * có consolidator, T-15-12). `shareOfBudgetTokens` = phần memory nằm trong token tính budget của agent (chèn + đọc +
 * consolidator; token Jev không tính vào budget agent, 02 §14.2) chia tổng token tính budget, chặn ở 1; tổng 0 → `null`.
 */
const MEMORY_SQL = `SELECT
  (SELECT TOTAL(tokens_est) FROM memory_usage WHERE kind = 'injected' AND COALESCE(mode, '') <> 'shadow'
    AND created_at >= ? AND created_at <= ?) AS inject,
  (SELECT TOTAL(tokens_est) FROM memory_usage WHERE kind = 'read' AND COALESCE(mode, '') <> 'shadow'
    AND created_at >= ? AND created_at <= ?) AS read,
  (SELECT TOTAL(COALESCE(input_tokens, 0) + COALESCE(output_tokens, 0)) FROM decisions WHERE substr(point, 1, 7) = 'memory.'
    AND created_at >= ? AND created_at <= ?) AS decision`;

export function usageMemory(services: KernelServices, from: number, to: number, budgetTokens: number): UsageReport['memory'] {
  const r = services.db.prepare(MEMORY_SQL).get<{ inject: number; read: number; decision: number }>(from, to, from, to, from, to);
  const injectTokensEst = whole(r?.inject ?? 0);
  const readTokensEst = whole(r?.read ?? 0);
  const consolidateTokens = 0;
  const inBudget = injectTokensEst + readTokensEst + consolidateTokens;
  return {
    injectTokensEst,
    readTokensEst,
    consolidateTokens,
    decisionTokens: whole(r?.decision ?? 0),
    shareOfBudgetTokens: budgetTokens > 0 ? Math.min(1, inBudget / budgetTokens) : null,
  };
}

// ───────────────────────── usage.report ─────────────────────────

/** Báo cáo usage đủ ba phần (F13 R7, F15 R48) cho một khoảng thời gian. */
export function usageReport(services: KernelServices, input: ApiParsedInput<'usage.report'>): ApiOutput<'usage.report'> {
  const { rows, total } = usageTurns(services, input);
  const { from, to } = input.range;
  return {
    rows,
    total,
    jev: { byPoint: usageJev(services, from, to) },
    memory: usageMemory(services, from, to, total.budgetTokens),
  };
}

export function registerUsageReportHandlers(router: KernelRouter): void {
  router.handle('usage.report', (input) => usageReport(router.services, input));
}
