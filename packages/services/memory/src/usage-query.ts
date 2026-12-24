// Số lần dùng memory trên máy này (F15 R31, R44, R47, R55; T-15-16) từ `memory_usage`, và query `memory.usage`. Chỉ đọc DB.
// "Được chèn" là dòng `mode: active` không bị cắt vì trần; shadow và mục bị cắt không vào prompt nên đếm riêng. Dòng `kind: read`
// do T-15-12 ghi: trước đó mọi số lần đọc là 0.
import { type ApiOutput, type ApiParsedInput, MEMORY_PAGE_MAX, type MemoryScope, type MemoryUsageTotals } from '@aidev/contracts';
import type { MemoryDb } from './episodes.ts';
import { byKey, decodeCursor, encodeCursor, fail, publicId, sortKey } from './public.ts';

const DAY = 86_400_000;
const RANGE_DAYS = { '7d': 7, '30d': 30, '90d': 90 } as const;

const INJECTED = "(mu.kind = 'injected' AND mu.mode = 'active' AND mu.reason IS NOT 'budget')";
const READ = "(mu.kind = 'read')";
const n = (where: string): string => `count(*) FILTER (WHERE ${where})`;
/** Đi từ unit (index `memory_usage_scope_unit_created`): `id` của mục nhóm trùng nhau giữa các project nên phải lọc theo project. */
const COUNTS_SQL = `SELECT mu.scope, mu.unit_id AS id, ${n(INJECTED)} AS injected, ${n(READ)} AS read
  FROM json_each(?) k CROSS JOIN memory_usage mu ON mu.scope = json_extract(k.value, '$[0]') AND mu.unit_id = json_extract(k.value, '$[1]') AND mu.created_at >= ?
    CROSS JOIN step_runs sr ON sr.id = mu.step_run_id CROSS JOIN sessions s ON s.id = sr.session_id
  WHERE s.project_id = ? GROUP BY mu.scope, mu.unit_id`;
const LAST_SQL = `SELECT sr.session_id AS id FROM memory_usage mu JOIN step_runs sr ON sr.id = mu.step_run_id JOIN sessions s ON s.id = sr.session_id
  WHERE mu.scope = ? AND mu.unit_id = ? AND s.project_id = ? AND (${INJECTED} OR ${READ}) ORDER BY mu.created_at DESC, mu.id DESC LIMIT 1`;
const OF_PROJECT = 'FROM sessions s JOIN step_runs sr ON sr.session_id = s.id JOIN memory_usage mu ON mu.step_run_id = sr.id WHERE s.project_id = ? AND mu.created_at >= ?';
const REPORT_SQL = `SELECT mu.scope, mu.unit_id AS id, ${n(INJECTED)} AS selected, ${n("mu.kind = 'injected' AND mu.mode = 'shadow'")} AS shadowSelected,
    ${n("mu.kind = 'injected' AND mu.mode = 'active' AND mu.reason = 'budget'")} AS cutByBudget, ${n(READ)} AS read, max(CASE WHEN ${INJECTED} OR ${READ} THEN mu.created_at END) AS lastAt
  ${OF_PROJECT} AND (? IS NULL OR mu.unit_id = ?) GROUP BY mu.scope, mu.unit_id`;
const TOKENS_SQL = `SELECT total(mu.tokens_est) FILTER (WHERE ${INJECTED}) AS inject, total(mu.tokens_est) FILTER (WHERE ${READ}) AS read ${OF_PROJECT}`;

export interface UnitCounts { injected: number; read: number }
interface UnitRef { scope: MemoryScope; id: string }
interface ReportRow { scope: MemoryScope; id: string; selected: number; shadowSelected: number; cutByBudget: number; read: number; lastAt: number | null }
const NONE: UnitCounts = { injected: 0, read: 0 };

export interface UsageReader {
  /** Số lần được chèn và được đọc trong `days` ngày qua, trong các session của project. */
  counts(projectId: string, units: readonly UnitRef[], days: number): (u: UnitRef) => UnitCounts;
  /** Session gần nhất đã chèn hoặc đọc mục (R55), không giới hạn thời gian. */
  lastSession(projectId: string, u: UnitRef): string | null;
  report(input: ApiParsedInput<'memory.usage'>): ApiOutput<'memory.usage'>;
}

export function createUsageReader(db: MemoryDb, now: () => number): UsageReader {
  const [counts, last, report, tokens] = [COUNTS_SQL, LAST_SQL, REPORT_SQL, TOKENS_SQL].map((sql) => db.prepare(sql)) as [Stmt, Stmt, Stmt, Stmt];
  const project = db.prepare('SELECT 1 FROM projects WHERE id = ?');
  const since = (days: number): number => now() - days * DAY;

  const totals = (projectId: string, from: number): MemoryUsageTotals => {
    const t = tokens.get<{ inject: number; read: number }>(projectId, from);
    // Phase 2: memory không hỏi Jev (R28) và chưa có consolidator (R34). Bảng quyết định của Jev chỉ vài file được đọc (INV-15).
    return { injectTokensEst: Math.round(t?.inject ?? 0), readTokensEst: Math.round(t?.read ?? 0), consolidateTokens: 0, decisionCalls: 0, decisionTokens: 0 };
  };

  return {
    counts(projectId, units, days) {
      const rows = counts.all<UnitRef & UnitCounts>(JSON.stringify(units.map((u) => [u.scope, u.id])), since(days), projectId);
      const found = new Map(rows.map((r) => [`${r.scope}\0${r.id}`, { injected: r.injected, read: r.read }]));
      return (u) => found.get(`${u.scope}\0${u.id}`) ?? NONE;
    },
    lastSession: (projectId, u) => last.get<{ id: string }>(u.scope, u.id, projectId)?.id ?? null,
    report({ projectId, entryId = null, range, cursor, limit }) {
      if (!project.get(projectId)) throw fail('not_found', 'project_not_found', 'Không có project');
      const [from, after] = [since(RANGE_DAYS[range]), decodeCursor(cursor)];
      const rows = report.all<ReportRow>(projectId, from, entryId, entryId).map((r) => ({ key: sortKey(r.scope, r.id), r })).filter((x) => x.key > after).sort(byKey);
      const page = rows.slice(0, Math.min(limit, MEMORY_PAGE_MAX));
      const end = page.at(-1);
      return {
        totals: totals(projectId, from),
        items: page.map(({ r: { id, ...r } }) => ({ unitId: publicId(id), ...r })),
        nextCursor: end && rows.length > page.length ? encodeCursor(end.key) : null,
      };
    },
  };
}
type Stmt = ReturnType<MemoryDb['prepare']>;
