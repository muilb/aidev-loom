// `on_fail.feedback: findings` (02 §3.7, F06 T-06-12): finding `open` / `reopened` mà bước fail báo ra được đưa vào
// prompt bước đích. Danh sách ghi vào `step_run_feedback` cùng transaction với quyết định goto (INV-18); lúc chạy
// bước đích chỉ đọc lại các mục còn `open` / `reopened`, nên finding bị bỏ qua sau đó không bao giờ vào feedback.
import { FINDING_SEVERITIES, type Db, type Finding, type FindingSeverity, type FindingSource } from '@aidev/contracts';
import type { ReviewWrite, StepRunRow } from '@aidev/kernel';

/** Trần số finding đưa vào một step run (gói 20 KB do `steps/agent` cắt tiếp theo severity). */
export const FEEDBACK_MAX = 100;
const MSG_MAX = 4000;
const FILE_MAX = 1024;

/** Thứ tự mức: 0 = nặng nhất. */
export const rankOf = (s: FindingSeverity): number => FINDING_SEVERITIES.indexOf(s);
/** Cùng thứ tự với `rankOf`, viết bằng SQL. */
export const severityRank = (column: string): string =>
  `CASE ${column} ${FINDING_SEVERITIES.map((s, i) => `WHEN '${s}' THEN ${i}`).join(' ')} ELSE ${FINDING_SEVERITIES.length} END`;
const SEVERITY_ORDER = severityRank('f.severity');

export interface FindingRow {
  id: string;
  file: string | null;
  line: number | null;
  severity: FindingSeverity;
  message: string;
  source: FindingSource;
  state: 'open' | 'reopened';
  fallback?: true;
}

/** Ghi `step_run_feedback` cho step run đích: finding còn mở mà step run fail `from` báo ra; `wholeStep`: mà mọi lần chạy của bước đó đã báo. */
export function feedbackWrite(from: StepRunRow, stepRunId: string, wholeStep = false): ReviewWrite {
  const runs = wholeStep ? '(SELECT id FROM step_runs WHERE session_id = ? AND step_id = ?)' : '(?)';
  return (db) => {
    db.prepare(
      `INSERT OR IGNORE INTO step_run_feedback (step_run_id, finding_id)
       SELECT ?, f.id FROM findings f
        WHERE f.id IN (SELECT finding_id FROM finding_occurrences WHERE step_run_id IN ${runs}) AND f.state IN ('open', 'reopened')
        ORDER BY ${SEVERITY_ORDER}, f.id LIMIT ${FEEDBACK_MAX}`,
    ).run(stepRunId, ...(wholeStep ? [from.sessionId, from.stepId] : [from.id]));
    return 'ok';
  };
}

export const readFindings = (rows: readonly FindingRow[]): Finding[] =>
  rows.map((r) => ({ ...r, file: r.file === null ? null : r.file.slice(0, FILE_MAX), message: r.message.slice(0, MSG_MAX) }));

/** Feedback của step run: mục đã ghi còn `open` / `reopened` (không bao giờ `dismissed`, INV-18), nặng trước. */
export function readFeedback(db: Db, stepRunId: string): Finding[] {
  const rows = db.prepare(
    `SELECT f.id AS id, f.file AS file, f.line AS line, f.severity AS severity, f.message AS message, f.source AS source, f.state AS state
       FROM step_run_feedback b JOIN findings f ON f.id = b.finding_id
      WHERE b.step_run_id = ? AND f.state IN ('open', 'reopened') ORDER BY ${SEVERITY_ORDER}, f.id LIMIT ${FEEDBACK_MAX}`,
  ).all<FindingRow>(stepRunId);
  return readFindings(rows);
}
