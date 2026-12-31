// @aidev/service-session-views (checks) — `session.checks` (F03 R6, F08 §6, T-03-10): tab Kiểm tra / thẻ duyệt của màn session.
// Chỉ đọc: step run của bước `check` / `policy` trong snapshot (INV-04), `step_runs.output_json` (F08 §6), mới nhất trước,
// ≤ 50 mỗi trang (INV-11). Đuôi output ≤ 16 KB qua `CheckOutputPort` (engine-host nối, T-03-12; file đã che secret khi ghi,
// INV-12). Chưa nối port → `outputTail: null` (contract: chưa có / không đọc được file).
import {
  CHECK_OUTPUT_TAIL_MAX_BYTES, CheckStepOutputSchema, PolicyStepOutputSchema, utf8Bytes,
  type ApiOutput, type ApiParsedInput, type CheckResultView, type CheckRunResult, type CheckRunView, type StepRunState,
} from '@aidev/contracts';
import { readSnapshot, requireSessionRow, type KernelRouter, type KernelServices } from '@aidev/kernel';
import { decodeRunCursor, encodeRunCursor } from './memory-usage.ts';

/**
 * Đọc đuôi file output của một check (T-03-12: chỉ trong `<AIDEV_HOME>/sessions/<id>/`, từ chối đường dẫn ngoài thư mục
 * đó). `outputPath` nguyên văn trong `output_json`; trả ≤ `maxBytes` byte cuối, `truncated` = file dài hơn; null = không có file.
 */
export interface CheckOutputPort {
  tail(sessionId: string, outputPath: string, maxBytes: number): Promise<{ text: string; truncated: boolean } | null>;
}

interface RunRow {
  id: string;
  stepId: string;
  attempt: number;
  state: StepRunState;
  startedAt: number | null;
  endedAt: number | null;
  o: string | null;
}

const RUNS_SQL = (steps: number, filter: string) => `SELECT id, step_id AS stepId, attempt, state, started_at AS startedAt,
  ended_at AS endedAt, output_json AS o FROM step_runs
  WHERE session_id = ? AND step_id IN (${Array(steps).fill('?').join(', ')})${filter} ORDER BY id DESC LIMIT ?`;

function parseJson(raw: string | null): Record<string, unknown> {
  try {
    const v: unknown = raw === null ? null : JSON.parse(raw);
    return v !== null && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Giữ `max` byte UTF-8 cuối, không để lại nửa ký tự ở đầu. */
function lastUtf8(s: string, max: number): { text: string; cut: boolean } {
  if (utf8Bytes(s) <= max) return { text: s, cut: false };
  const buf = Buffer.from(s, 'utf8');
  return { text: buf.subarray(buf.length - max).toString('utf8').replace(/^\uFFFD+/, ''), cut: true };
}

async function resultView(sessionId: string, r: CheckRunResult, port: CheckOutputPort | undefined): Promise<CheckResultView> {
  const { outputPath, ...rest } = r;
  // Lỗi port (vd đường dẫn ngoài thư mục session) chỉ làm mất đuôi output, không làm hỏng cả trang.
  const t = port ? await port.tail(sessionId, outputPath, CHECK_OUTPUT_TAIL_MAX_BYTES).catch(() => null) : null;
  if (!t) return { ...rest, outputTail: null, outputTruncated: false };
  const cap = lastUtf8(t.text, CHECK_OUTPUT_TAIL_MAX_BYTES);
  return { ...rest, outputTail: cap.text, outputTruncated: t.truncated || cap.cut };
}

/** Output F08 §6 của step run; chỉ lấy trường của contract (`untrustedCommand`, `gitConfig` không lên tab). Sai dạng → null. */
async function runView(sessionId: string, r: RunRow, uses: 'check' | 'policy', port: CheckOutputPort | undefined): Promise<CheckRunView> {
  const common = { stepRunId: r.id, stepId: r.stepId, attempt: r.attempt, state: r.state, auto: uses === 'policy', startedAt: r.startedAt, endedAt: r.endedAt };
  const o = parseJson(r.o);
  if (uses === 'policy') {
    const p = PolicyStepOutputSchema.safeParse({ checkedSha: o.checkedSha, violations: o.violations, overridden: o.overridden });
    return { ...common, uses, output: p.success ? p.data : null };
  }
  const c = CheckStepOutputSchema.safeParse({ checkedSha: o.checkedSha, results: o.results });
  if (!c.success) return { ...common, uses, output: null };
  const results = await Promise.all(c.data.results.map((x) => resultView(sessionId, x, port)));
  return { ...common, uses, output: { checkedSha: c.data.checkedSha, results } };
}

/** `session.checks`: trang các lần chạy `check` / `policy` (mới nhất trước); `stepRunId` = chỉ lần chạy đó. */
export async function sessionChecks(services: KernelServices, port: CheckOutputPort | undefined, input: ApiParsedInput<'session.checks'>): Promise<ApiOutput<'session.checks'>> {
  const db = services.db;
  const row = requireSessionRow(db, input.sessionId);
  const usesOf = new Map<string, 'check' | 'policy'>();
  for (const s of readSnapshot(db, row.snapshot).workflow.steps) if (s.uses === 'check' || s.uses === 'policy') usesOf.set(s.id, s.uses);
  if (usesOf.size === 0) return { items: [], nextCursor: null };
  const params: (string | number)[] = [input.sessionId, ...usesOf.keys()];
  let filter = '';
  if (input.stepRunId !== undefined) {
    filter += ' AND id = ?';
    params.push(input.stepRunId);
  }
  if (input.cursor !== undefined) {
    filter += ' AND id < ?';
    params.push(decodeRunCursor(input.cursor));
  }
  const rows = db.prepare(RUNS_SQL(usesOf.size, filter)).all<RunRow>(...params, input.limit + 1);
  const page = rows.slice(0, input.limit);
  const items = await Promise.all(page.map((r) => runView(input.sessionId, r, usesOf.get(r.stepId) ?? 'check', port)));
  const last = page.at(-1);
  return { items, nextCursor: rows.length > input.limit && last ? encodeRunCursor(last.id) : null };
}

/** Đăng ký query `session.checks` (F03 R6): luôn có; `port` vắng (engine-host chưa nối, T-03-12) → `outputTail: null`. */
export function registerChecksViewHandlers(router: KernelRouter, port?: CheckOutputPort): void {
  router.handle('session.checks', (input) => sessionChecks(router.services, port, input));
}
