// `session.reviews` (T-07-12, F07 §5, §6, 02 §11): các lần chạy bước `review` của session, mới nhất trước. Provider, verdict và danh sách
// ngữ cảnh ở `step_runs.output_json`; finding của từng reviewer là các dòng `finding_occurrences` cùng `reporter`.
import {
  type ApiOutput, type ApiParsedInput, type Db, REVIEW_LIMITS, type ReviewFindingView, ReviewFindingViewSchema,
  type ReviewRunView, ReviewStepOutputSchema,
} from '@aidev/contracts';
import { type KernelRouter, readSnapshot, requireSessionRow } from '@aidev/kernel';
import { severityRank } from './feedback.ts';
import { shown } from './shown.ts';

/** Trang dừng sau lần chạy làm tổng chữ của finding vượt mức này; các lần chạy còn lại ở trang sau (INV-11). */
const PAGE_CHARS = 200_000;

type RunRow = Omit<ReviewRunView, 'output'> & { out: string | null };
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

function runView(db: Db, { out, ...run }: RunRow): ReviewRunView {
  const o = ReviewStepOutputSchema.safeParse(parse(out));
  if (!o.success) return { ...run, output: null };
  const { reviews, ...rest } = o.data;
  const said = saidIn(db, run.stepRunId);
  return { ...run, output: { ...rest, reviewers: reviews.map((r) => ({ ...r, findings: said.get(r.reporter) ?? [] })) } };
}

const charsOf = (r: ReviewRunView): number =>
  (r.output?.reviewers ?? []).flatMap((x) => x.findings).reduce((n, f) => n + f.message.length + (f.file?.length ?? 0), 0);

export function sessionReviews(db: Db, input: ApiParsedInput<'session.reviews'>): ApiOutput<'session.reviews'> {
  const row = requireSessionRow(db, input.sessionId);
  const steps = readSnapshot(db, row.snapshot).workflow.steps.filter((s) => s.uses === 'review').map((s) => s.id);
  if (steps.length === 0) return { items: [], nextCursor: null };
  const only = [...(input.stepRunId === undefined ? [] : [['id = ?', input.stepRunId]]), ...(input.cursor === undefined ? [] : [['id < ?', input.cursor]])];
  const rows = db.prepare(
    `SELECT id AS stepRunId, step_id AS stepId, attempt, iteration, state, reason, started_at AS startedAt, ended_at AS endedAt, output_json AS out
       FROM step_runs WHERE session_id = ? AND step_id IN (${steps.map(() => '?').join(', ')})${only.map(([w]) => ` AND ${w}`).join('')}
      ORDER BY id DESC LIMIT ?`,
  ).all<RunRow>(input.sessionId, ...steps, ...only.map(([, v]) => v as string), input.limit + 1);
  const items: ReviewRunView[] = [];
  for (let chars = 0; items.length < Math.min(rows.length, input.limit) && chars <= PAGE_CHARS; chars += charsOf(items.at(-1) as ReviewRunView)) {
    items.push(runView(db, rows[items.length] as RunRow));
  }
  return { items, nextCursor: rows.length > items.length ? (items.at(-1)?.stepRunId ?? null) : null };
}

/** Query đọc, không ghi gì. */
export function registerReviewsQuery(router: KernelRouter): void {
  router.handle('session.reviews', (input) => sessionReviews(router.services.db, input));
}
