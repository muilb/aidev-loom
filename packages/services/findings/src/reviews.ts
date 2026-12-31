// `session.reviews` (T-07-12, F07 §5, §6, 02 §11): các lần chạy bước `review` của session, mới nhất trước. Provider, verdict và danh sách
// ngữ cảnh ở `step_runs.output_json`; finding của từng reviewer là các dòng `finding_occurrences` cùng `reporter`. Bước `agent` có
// `fail_when` (F06 §5) cũng nằm ở đây, kết quả ở `self`.
import {
  type ApiOutput, type ApiParsedInput, type Db, REVIEW_LIMITS, type ReviewFindingView, ReviewFindingViewSchema,
  type ReviewRunView, ReviewStepOutputSchema, type SelfReportView, type WorkflowStep,
} from '@aidev/contracts';
import { type KernelRouter, readSnapshot, requireSessionRow } from '@aidev/kernel';
import { severityRank } from './feedback.ts';
import { shown } from './shown.ts';

/** Trang dừng sau lần chạy làm tổng chữ của finding vượt mức này; các lần chạy còn lại ở trang sau (INV-11). */
const PAGE_CHARS = 200_000;

type RunRow = Omit<ReviewRunView, 'output' | 'self'> & { out: string | null };
interface Said { id: string; state: string; reporter: string; severity: string; raw: string | null; file: string | null; line: number | null; message: string }

function parse(raw: string | null): unknown {
  try {
    return raw === null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

/** Finding theo từng reviewer, nặng trước, mỗi reviewer tối đa `REVIEW_LIMITS.findings`. Lời và vị trí lấy ở lần báo đó; `raw_json` hỏng thì dùng của finding. */
function saidIn(db: Db, stepRunId: string): Map<string, ReviewFindingView[]> {
  const rows = db.prepare(
    `SELECT f.id, f.state, f.file, f.line, f.message, o.reporter, o.severity, o.raw_json AS raw FROM (
       SELECT *, ROW_NUMBER() OVER (PARTITION BY reporter ORDER BY ${severityRank('severity')}, finding_id) AS nth FROM finding_occurrences WHERE step_run_id = ?
     ) o JOIN findings f ON f.id = o.finding_id WHERE o.nth <= ? ORDER BY o.reporter, o.nth`,
  ).all<Said>(stepRunId, REVIEW_LIMITS.findings);
  const by = new Map<string, ReviewFindingView[]>();
  for (const { reporter, raw, ...f } of rows) {
    const { file, line, message } = (parse(raw) ?? {}) as Partial<ReviewFindingView>;
    const own = ReviewFindingViewSchema.safeParse({ ...f, file, line, message });
    const view = own.success ? own.data : ReviewFindingViewSchema.parse(f);
    by.set(reporter, [...(by.get(reporter) ?? []), { ...view, ...shown(view) }]);
  }
  return by;
}

/** Kết quả bước `agent` tự chấm: có câu trả lời đúng khuôn, và bước đạt hoặc trượt vì chính câu trả lời đó. */
function selfReport(db: Db, { out, ...run }: RunRow): SelfReportView | null {
  const o = parse(out) as { structured?: unknown; passedBy?: unknown } | null;
  const judged = run.state === 'passed' || (run.state === 'failed' && (run.reason === 'step_failed' || run.reason === 'stuck'));
  if (!judged || o?.structured === undefined) return null;
  const fallback = db.prepare("SELECT 1 AS found FROM finding_occurrences WHERE step_run_id = ? AND json_valid(raw_json) AND json_extract(raw_json, '$.fallback') = 1 LIMIT 1").get(run.stepRunId);
  return { findings: saidIn(db, run.stepRunId).get('') ?? [], fallback: fallback !== undefined, dismissed: o.passedBy === 'dismissed' };
}

/** Bước có mặt ở query này: `review`, và `agent` tự báo được là chưa đạt. */
const reports = (s: WorkflowStep): boolean => s.uses === 'review' || (s.uses === 'agent' && s.fail_when !== undefined);

function runView(db: Db, { out, ...run }: RunRow, uses: string | undefined): ReviewRunView {
  if (uses === 'agent') {
    const self = selfReport(db, { out, ...run });
    return { ...run, output: null, ...(self ? { self } : {}) };
  }
  const o = ReviewStepOutputSchema.safeParse(parse(out));
  if (!o.success) return { ...run, output: null };
  const { reviews, ...rest } = o.data;
  const said = saidIn(db, run.stepRunId);
  return { ...run, output: { ...rest, reviewers: reviews.map((r) => ({ ...r, findings: said.get(r.reporter) ?? [] })) } };
}

const charsOf = (r: ReviewRunView): number =>
  [...(r.output?.reviewers ?? []), ...(r.self ? [r.self] : [])].flatMap((x) => x.findings).reduce((n, f) => n + f.message.length + (f.file?.length ?? 0), 0);

export function sessionReviews(db: Db, input: ApiParsedInput<'session.reviews'>): ApiOutput<'session.reviews'> {
  const row = requireSessionRow(db, input.sessionId);
  const steps = readSnapshot(db, row.snapshot).workflow.steps.filter(reports);
  if (steps.length === 0) return { items: [], nextCursor: null };
  const only = [...(input.stepRunId === undefined ? [] : [['id = ?', input.stepRunId]]), ...(input.cursor === undefined ? [] : [['id < ?', input.cursor]])];
  const rows = db.prepare(
    `SELECT id AS stepRunId, step_id AS stepId, attempt, iteration, state, reason, started_at AS startedAt, ended_at AS endedAt, output_json AS out
       FROM step_runs WHERE session_id = ? AND step_id IN (${steps.map(() => '?').join(', ')})${only.map(([w]) => ` AND ${w}`).join('')}
      ORDER BY id DESC LIMIT ?`,
  ).all<RunRow>(input.sessionId, ...steps.map((s) => s.id), ...only.map(([, v]) => v as string), input.limit + 1);
  const items: ReviewRunView[] = [];
  for (let chars = 0; items.length < Math.min(rows.length, input.limit) && chars <= PAGE_CHARS; chars += charsOf(items.at(-1) as ReviewRunView)) {
    const row = rows[items.length] as RunRow;
    items.push(runView(db, row, steps.find((s) => s.id === row.stepId)?.uses));
  }
  return { items, nextCursor: rows.length > items.length ? (items.at(-1)?.stepRunId ?? null) : null };
}

/** Query đọc, không ghi gì. */
export function registerReviewsQuery(router: KernelRouter): void {
  router.handle('session.reviews', (input) => sessionReviews(router.services.db, input));
}
