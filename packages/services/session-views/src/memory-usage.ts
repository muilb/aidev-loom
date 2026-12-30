// @aidev/service-session-views (memory usage) — `session.memoryUsage` (F03 R14, F15 R31, T-03-26): dòng Memory mỗi lượt agent.
// Chỉ đọc `memory_usage` theo step run của session (index `memory_usage_step_run`), nhóm theo step run, mới nhất trước.
// `level` = mức memory hiệu lực của bước (F15 R46): `memory:` của bước trong snapshot, vắng → cấu hình memory đã đóng
// băng trong snapshot (INV-04). Mỗi trang ≤ 50 step run, mỗi step run ≤ 500 bản ghi (INV-11).
import {
  ApiFailure, MemoryLevelSchema, MemoryUsageRecordSchema, SESSION_MEMORY_RECORDS_MAX, StepMemorySchema, apiError,
  type ApiOutput, type ApiParsedInput, type MemoryLevel, type MemoryUsageRecord,
} from '@aidev/contracts';
import { readSnapshot, requireSessionRow, type KernelRouter, type KernelServices } from '@aidev/kernel';

interface GroupRow {
  id: string;
  stepId: string;
  createdAt: number;
  n: number;
}

interface UsageRow {
  kind: string;
  unitId: string;
  scope: string;
  tier: string | null;
  tokensEst: number | null;
  decisionId: string | null;
  strategy: string | null;
  mode: string | null;
  level: string | null;
  score: number | null;
  signalsJson: string | null;
  reason: string | null;
  bytesRead: number | null;
}

const GROUPS_SQL = (filter: string) => `SELECT sr.id, sr.step_id AS stepId, MIN(mu.created_at) AS createdAt, COUNT(*) AS n
  FROM step_runs sr JOIN memory_usage mu ON mu.step_run_id = sr.id
  WHERE sr.session_id = ?${filter} GROUP BY sr.id ORDER BY sr.id DESC LIMIT ?`;
const RECORDS_SQL = `SELECT kind, unit_id AS unitId, scope, tier, tokens_est AS tokensEst, decision_id AS decisionId, strategy, mode,
  level, score, signals_json AS signalsJson, reason, bytes_read AS bytesRead
  FROM memory_usage WHERE step_run_id = ? ORDER BY created_at, id LIMIT ?`;

/** Cursor theo id step run (mới nhất trước), dùng chung với `session.checks`. */
export const encodeRunCursor = (stepRunId: string) => Buffer.from(JSON.stringify({ r: stepRunId }), 'utf8').toString('base64url');
export function decodeRunCursor(c: string): string {
  try {
    const v = JSON.parse(Buffer.from(c, 'base64url').toString('utf8')) as { r?: unknown };
    if (typeof v.r === 'string' && v.r !== '') return v.r;
  } catch {
    // rơi xuống lỗi bên dưới
  }
  throw new ApiFailure(apiError('invalid_input', 'Cursor không hợp lệ', { reason: 'cursor' }));
}

function signalsOf(json: string | null): unknown {
  if (json === null) return [];
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

/** Dòng DB → bản ghi contract, nguyên giá trị lưu (UI không tính lại, AC-03-13). Dòng sai contract bị bỏ. */
function recordOf(r: UsageRow): MemoryUsageRecord | null {
  const { signalsJson, ...rest } = r;
  const parsed = MemoryUsageRecordSchema.safeParse({ ...rest, signals: signalsOf(signalsJson) });
  return parsed.success ? parsed.data : null;
}

/**
 * Mức memory hiệu lực của từng bước: `with.memory` của bước `agent` (`{level}`; `off` → null); vắng → `level` của cấu
 * hình memory trong snapshot; không xác định được → null.
 */
function levelsOf(services: KernelServices, snapshotHash: string): (stepId: string) => MemoryLevel | null {
  const snap = readSnapshot(services.db, snapshotHash);
  const fromConfig = MemoryLevelSchema.safeParse((snap.slots.memoryConfig as { level?: unknown } | undefined)?.level);
  const projectLevel = fromConfig.success ? fromConfig.data : null;
  const steps = new Map(snap.workflow.steps.map((s) => [s.id, StepMemorySchema.safeParse(s.with?.memory)]));
  return (stepId) => {
    const m = steps.get(stepId);
    if (!m?.success) return projectLevel;
    return m.data === 'off' ? null : m.data.level;
  };
}

/** `session.memoryUsage`: trang nhóm theo step run (mới nhất trước); step run không có bản ghi không xuất hiện. */
export function sessionMemoryUsage(services: KernelServices, input: ApiParsedInput<'session.memoryUsage'>): ApiOutput<'session.memoryUsage'> {
  const db = services.db;
  const row = requireSessionRow(db, input.sessionId);
  const params: (string | number)[] = [input.sessionId];
  let filter = '';
  if (input.stepRunId !== undefined) {
    filter += ' AND sr.id = ?';
    params.push(input.stepRunId);
  }
  if (input.cursor !== undefined) {
    filter += ' AND sr.id < ?';
    params.push(decodeRunCursor(input.cursor));
  }
  const groups = db.prepare(GROUPS_SQL(filter)).all<GroupRow>(...params, input.limit + 1);
  const page = groups.slice(0, input.limit);
  const level = page.length > 0 ? levelsOf(services, row.snapshot) : () => null;
  const items = page.map((g) => ({
    stepRunId: g.id,
    level: level(g.stepId),
    createdAt: g.createdAt,
    records: db.prepare(RECORDS_SQL).all<UsageRow>(g.id, SESSION_MEMORY_RECORDS_MAX).map(recordOf).filter((x) => x !== null),
    moreRecords: Math.max(0, g.n - SESSION_MEMORY_RECORDS_MAX),
  }));
  const last = page.at(-1);
  return { items, nextCursor: groups.length > input.limit && last ? encodeRunCursor(last.id) : null };
}

/** Đăng ký query `session.memoryUsage` (F03 R14): chỉ cần DB. */
export function registerMemoryUsageViewHandlers(router: KernelRouter): void {
  router.handle('session.memoryUsage', (input) => sessionMemoryUsage(router.services, input));
}
