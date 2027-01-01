// @aidev/service-views (usage) — `usage.report` (F13 R7): phần `agent_turns` (T-13-08) tổng theo project / workflow /
// provider / ngày trong khoảng `started_at`, phần Jev từ `decisions` và cột Memory (F15 R47–R48) trong cùng khoảng
// (T-13-09). Mỗi phần là truy vấn tổng hợp SQL (không quét event), trả ≤ 500 dòng (INV-11).
import {
  DECISION_SOURCES, DecisionPointSchema,
  type ApiOutput, type ApiParsedInput, type DecisionSource, type MemoryUsageTotals, type UsageGroupBy, type UsageReport, type UsageRow,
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
const BUDGET_TOKENS_SQL = 'TOTAL(ROUND(COALESCE(t.input_tokens, 0) - 0.9 * COALESCE(t.cache_read, 0) + COALESCE(t.output_tokens, 0)))';
const AGG_SQL = `COUNT(*) AS turns,
  ${BUDGET_TOKENS_SQL} AS budgetTokens,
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

/** Phạm vi của `memoryTotals`; điều kiện vắng = không giới hạn. `from` / `to` gồm hai đầu, theo `created_at`. */
export interface MemoryTotalsScope {
  from?: number;
  to?: number;
  projectId?: string;
  sessionId?: string;
  stepRunId?: string;
}

/** Điều kiện theo phạm vi: [cột của `memory_usage`, cột của `decisions`]. */
const MEMORY_SCOPE: Readonly<Record<keyof MemoryTotalsScope, readonly [string, string]>> = {
  from: ['created_at >= ?', 'created_at >= ?'],
  to: ['created_at <= ?', 'created_at <= ?'],
  projectId: ['step_run_id IN (SELECT r.id FROM step_runs r JOIN sessions s ON s.id = r.session_id WHERE s.project_id = ?)', 'session_id IN (SELECT id FROM sessions WHERE project_id = ?)'],
  sessionId: ['step_run_id IN (SELECT id FROM step_runs WHERE session_id = ?)', 'session_id = ?'],
  stepRunId: ['step_run_id = ?', 'step_run_id = ?'],
};

/**
 * Lượt của các bước khai `notes: true` trong workflow (R34). Tìm workflow có bước đó trước, một lần cho mỗi snapshot; hỏi một session hay một
 * bước thì chỉ mở đúng snapshot của nó, vì chi tiết session đọc số này liên tục.
 * `t.started_at >= s.created_at` luôn đúng; nó để SQLite dùng chỉ mục theo giờ, vì bảng lượt không có chỉ mục theo lần chạy bước.
 */
const NOTES_SCOPE: Readonly<Record<keyof MemoryTotalsScope, string>> = {
  from: 't.started_at >= ?', to: 't.started_at <= ?', projectId: 's.project_id = ?', sessionId: 's.id = ?', stepRunId: 'sr.id = ?',
};
function notesTokens(db: KernelServices['db'], scope: MemoryTotalsScope): number {
  const on = (Object.keys(NOTES_SCOPE) as (keyof MemoryTotalsScope)[]).filter((k) => scope[k] !== undefined);
  const only = scope.sessionId !== undefined ? 'WHERE hash = (SELECT workflow_snapshot FROM sessions WHERE id = ?)'
    : scope.stepRunId !== undefined ? 'WHERE hash = (SELECT s.workflow_snapshot FROM sessions s JOIN step_runs r ON r.session_id = s.id WHERE r.id = ?)' : '';
  const row = db.prepare(`WITH snaps AS MATERIALIZED (SELECT hash, workflow_json FROM workflow_snapshots ${only}),
    noted AS MATERIALIZED (SELECT n.hash, json_extract(st.value, '$.id') AS step FROM snaps n, json_each(n.workflow_json, '$.workflow.steps') st WHERE json_extract(st.value, '$.with.notes') = 1)
    SELECT ${BUDGET_TOKENS_SQL} AS n FROM noted JOIN sessions s ON s.workflow_snapshot = noted.hash JOIN step_runs sr ON sr.session_id = s.id AND sr.step_id = noted.step
    JOIN agent_turns t ON t.step_run_id = sr.id AND t.started_at >= s.created_at WHERE ${['1', ...on.map((k) => NOTES_SCOPE[k])].join(' AND ')}`)
    .get<{ n: number }>(...(only === '' ? [] : [(scope.sessionId ?? scope.stepRunId) as string]), ...on.map((k) => scope[k] as string | number));
  return whole(row?.n ?? 0);
}

/** Lượt "Nhờ AI gom nhóm" (R38) không thuộc session hay bước nào. */
function groupTokens(db: KernelServices['db'], { sessionId, stepRunId, projectId, from, to }: MemoryTotalsScope): number {
  if (sessionId !== undefined || stepRunId !== undefined) return 0;
  const on = ([['t.project_id = ?', projectId], ['t.created_at >= ?', from], ['t.created_at <= ?', to]] as const).filter(([, v]) => v !== undefined);
  const row = db.prepare(`SELECT ${BUDGET_TOKENS_SQL} AS n FROM memory_group_runs t WHERE ${['1', ...on.map(([sql]) => sql)].join(' AND ')}`).get<{ n: number }>(...on.map(([, v]) => v as string | number));
  return whole(row?.n ?? 0);
}

/**
 * Chi phí memory (`usage.memory`, F15 R47; T-15-12), một cách tính cho session, step run, project và báo cáo. `*TokensEst` = tổng
 * `tokens_est` của `memory_usage`, là **ước lượng**: khối đã chèn (bỏ `mode: shadow` và mục bị cắt, không vào prompt) và phần
 * agent tự đọc. `decision*` = số bản ghi và token vào + ra của `decisions` điểm `memory.*` (chính xác, chỉ đếm, không đọc nhãn).
 * `consolidateTokens` = token tính budget của các lượt ở bước khai `notes: true` (chính xác, từ `agent_turns`) và của các lượt "Nhờ AI gom nhóm"
 * (từ `memory_group_runs`, chỉ khi hỏi theo project hay toàn máy).
 */
export function memoryTotals({ db }: Pick<KernelServices, 'db'>, scope: MemoryTotalsScope): MemoryUsageTotals {
  const on = (Object.keys(MEMORY_SCOPE) as (keyof MemoryTotalsScope)[]).filter((k) => scope[k] !== undefined);
  const args = on.map((k) => scope[k] as string | number);
  const where = (table: 0 | 1) => ['1', ...on.map((k) => MEMORY_SCOPE[k][table])].join(' AND ');
  const u = db.prepare(`SELECT TOTAL(tokens_est) FILTER (WHERE kind = 'injected' AND mode IS NOT 'shadow' AND reason IS NOT 'budget') AS inject,
    TOTAL(tokens_est) FILTER (WHERE kind = 'read') AS read FROM memory_usage WHERE ${where(0)}`).get<{ inject: number; read: number }>(...args);
  const d = db.prepare(`SELECT COUNT(*) AS calls, TOTAL(COALESCE(input_tokens, 0) + COALESCE(output_tokens, 0)) AS tokens
    FROM decisions WHERE substr(point, 1, 7) = 'memory.' AND ${where(1)}`).get<{ calls: number; tokens: number }>(...args);
  return { injectTokensEst: whole(u?.inject ?? 0), readTokensEst: whole(u?.read ?? 0), consolidateTokens: notesTokens(db, scope) + groupTokens(db, scope), decisionCalls: d?.calls ?? 0, decisionTokens: whole(d?.tokens ?? 0) };
}

/**
 * Cột Memory (F15 R48) trong khoảng. `shareOfBudgetTokens` = phần memory nằm trong token tính budget của agent (chèn + đọc +
 * consolidator; token Jev không tính vào budget agent, 02 §14.2) chia tổng token tính budget, chặn ở 1; tổng 0 → `null`.
 */
export function usageMemory(services: KernelServices, from: number, to: number, budgetTokens: number): UsageReport['memory'] {
  const { decisionCalls: _calls, ...m } = memoryTotals(services, { from, to });
  // Lượt gom nhóm không nằm trong `budgetTokens` nên cũng không vào tỉ lệ.
  const inBudget = m.injectTokensEst + m.readTokensEst + m.consolidateTokens - groupTokens(services.db, { from, to });
  return { ...m, shareOfBudgetTokens: budgetTokens > 0 ? Math.min(1, inBudget / budgetTokens) : null };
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
