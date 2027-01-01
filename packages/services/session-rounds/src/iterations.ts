// @aidev/service-session-rounds (iterations) — `session.iterations` (F03 R12, AC-03-10; T-03-41): mỗi vòng vì sao mở, agent nhận vấn đề gì,
// commit nào, kết quả ra sao. Chỉ đọc dữ liệu đã ghi. Lời người và lời finding đi qua bộ che khoá trước khi ra màn hình.
import {
  COMMENT_MAX_CHARS, FINDING_SEVERITIES, ITERATION_FEEDBACK_MAX, ITERATION_MESSAGE_MAX, redactSecrets, SESSION_STEPS_MAX,
  type ApiOutput, type ApiParsedInput, type Db, type IterationFeedback, type SessionIteration, type StepRunState, type WorkflowStep,
} from '@aidev/contracts';
import { type KernelRouter, readSnapshot, requireSessionRow } from '@aidev/kernel';
import { findingRounds, type RoundFindings } from './finding-rounds.ts';

interface RunRow { id: string; stepId: string; state: StepRunState; cause: string | null; fromStep: string | null; fromOutput: string | null; before: string | null; after: string | null }

const RUNS_SQL = `SELECT r.id, r.step_id AS stepId, r.state, r.cause, c.step_id AS fromStep, c.output_json AS fromOutput, r.head_before AS "before", r.head_after AS "after"
  FROM step_runs r LEFT JOIN step_runs c ON c.id = r.cause_step_run_id WHERE r.session_id = ? AND r.iteration = ? ORDER BY r.id`;
const RANK = FINDING_SEVERITIES.map((s, i) => `WHEN '${s}' THEN ${i}`).join(' ');
const FEEDBACK_SQL = `SELECT f.id, f.severity, f.file, f.line, f.message, f.state FROM step_run_feedback b JOIN findings f ON f.id = b.finding_id
  WHERE b.step_run_id = ? ORDER BY CASE f.severity ${RANK} END, f.id LIMIT ${ITERATION_FEEDBACK_MAX}`;
const NONE: RoundFindings = { checked: false, counts: { found: 0, resolved: 0, reopened: 0, open: 0, dismissed: 0 } };

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

function commentOf(output: string | null): string | null {
  try {
    const { comment } = JSON.parse(output ?? '{}') as { comment?: unknown };
    return typeof comment === 'string' && comment !== '' ? clip(redactSecrets(comment), COMMENT_MAX_CHARS) : null;
  } catch {
    return null;
  }
}

function openedBy(run: RunRow | undefined): SessionIteration['opened'] {
  if (!run || run.fromStep === null || (run.cause !== 'goto' && run.cause !== 'request_changes')) return null;
  return { by: run.cause, stepId: run.fromStep, comment: run.cause === 'request_changes' ? commentOf(run.fromOutput) : null };
}

function commitsOf(runs: readonly RunRow[]): SessionIteration['commits'] {
  const from = runs.find((r) => r.before !== null)?.before;
  const to = runs.findLast((r) => r.after !== null)?.after;
  return from && to && from !== to ? { from, to } : null;
}

const feedbackOf = (db: Db, stepRunId: string): IterationFeedback[] =>
  db.prepare(FEEDBACK_SQL).all<IterationFeedback>(stepRunId).map((f) => ({
    ...f, file: f.file === null ? null : redactSecrets(f.file).slice(0, 1024), message: clip(redactSecrets(f.message), ITERATION_MESSAGE_MAX),
  }));

function viewOf(db: Db, sessionId: string, iteration: number, steps: readonly WorkflowStep[], found: RoundFindings): SessionIteration {
  const runs = db.prepare(RUNS_SQL).all<RunRow>(sessionId, iteration);
  const last = new Map(runs.map((r) => [r.stepId, r]));
  const first = runs[0];
  return {
    iteration,
    opened: openedBy(first),
    steps: steps.flatMap(({ id: stepId }) => {
      const r = last.get(stepId);
      return r ? [{ stepId, stepRunId: r.id, state: r.state }] : [];
    }),
    feedback: first ? feedbackOf(db, first.id) : [],
    commits: commitsOf(runs),
    checked: found.checked,
    findings: found.counts,
  };
}

export function sessionIterations(db: Db, input: ApiParsedInput<'session.iterations'>): ApiOutput<'session.iterations'> {
  const row = requireSessionRow(db, input.sessionId);
  const steps = readSnapshot(db, row.snapshot).workflow.steps.slice(0, SESSION_STEPS_MAX);
  const found = findingRounds(db, input.sessionId, steps, row.iteration);
  const top = Math.min(row.iteration, input.cursor === undefined ? row.iteration : Number(input.cursor) - 1);
  const items = Array.from({ length: Math.max(0, Math.min(top, input.limit)) }, (_, i) => viewOf(db, input.sessionId, top - i, steps, found[top - i - 1] ?? NONE));
  const end = top - items.length;
  return { items, nextCursor: items.length > 0 && end > 0 ? String(end + 1) : null };
}

export function registerIterationsViewHandlers(router: KernelRouter): void {
  router.handle('session.iterations', (input) => sessionIterations(router.services.db, input));
}
