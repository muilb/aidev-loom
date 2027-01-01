// @aidev/service-session-views (summary) — tóm tắt session từ dữ liệu có sẵn cho `summary: session` của bước `agent` (F06 R21), không gọi AI.
// Chỉ đọc. Chữ thô, chưa che khoá và chưa cắt: bước `agent` làm hai việc đó lúc ghép vào prompt.
import { type ApiOutput, type ApiParsedInput, CheckStepOutputSchema, type Db, FINDING_SEVERITIES, FINDING_STATES, type SessionSummary } from '@aidev/contracts';
import { readSnapshot, requireSessionRow } from '@aidev/kernel';

/** Phần gói này không tự đọc; engine-host nối. */
export interface SummaryDeps {
  db: Db;
  /** File đã commit trong session so với lúc bắt đầu. Session không có worktree → mảng rỗng; không đọc được → null. */
  files(sessionId: string): Promise<SessionSummary['files']>;
  /** Tiêu đề bài học đã có về các file này; không có kho, memory đang tắt hay không đọc được → mảng rỗng. */
  lessons(sessionId: string, paths: readonly string[]): Promise<readonly string[]>;
  /** Cùng hàm với query `session.findings` (`service-findings`). */
  findings(input: ApiParsedInput<'session.findings'>): ApiOutput<'session.findings'>;
}

/** Trần đọc mỗi loại: nhiều hơn hẳn phần vừa trong prompt, để số "còn lại" trong prompt vẫn đúng ở session thường (INV-11). */
export const SUMMARY_READ_MAX = 500;

interface StepRow { id: string; runs: number; state: string; reason: string | null; last: string }

// Dòng kết quả lấy từ lần chạy mới nhất của bước. Lần chạy đang hỏi không tính: nó chưa có kết quả.
const STEPS_SQL = `SELECT r.step_id AS id, n.runs, r.state, r.reason, r.id AS last FROM step_runs r
  JOIN (SELECT MAX(id) AS last, MIN(id) AS first, COUNT(*) AS runs FROM step_runs WHERE session_id = ? AND id <> ? GROUP BY step_id) n ON n.last = r.id
  ORDER BY n.first LIMIT ${SUMMARY_READ_MAX}`;
const REQUESTS_SQL = `SELECT comment FROM approvals WHERE session_id = ? AND decision = 'request_changes' AND comment IS NOT NULL ORDER BY decided_at, id LIMIT ${SUMMARY_READ_MAX}`;

/** Check của lần chạy mới nhất mỗi bước `check`. Output sai khuôn (bản app cũ, bước dừng trước khi chạy check) → không có dòng nào. */
function checksOf(db: Db, steps: readonly StepRow[]): SessionSummary['checks'] {
  const read = db.prepare('SELECT output_json AS o FROM step_runs WHERE id = ?');
  return steps.flatMap((s) => {
    const raw = read.get<{ o: string | null }>(s.last)?.o;
    const out = CheckStepOutputSchema.safeParse(raw ? JSON.parse(raw) : null);
    return out.success ? out.data.results.map((r) => ({ name: r.name, status: r.status })) : [];
  });
}

/** Cùng hàm với tab Kiểm tra; nặng trước, cùng mức thì theo thứ tự tạo. */
const findingsOf = (d: SummaryDeps, sessionId: string): SessionSummary['findings'] =>
  d.findings({ sessionId, states: FINDING_STATES.filter((s) => s !== 'merged_into'), limit: SUMMARY_READ_MAX }).items
    .map(({ severity, file, line, message, state, note }) => ({ severity, file, line, message, state, note }))
    .sort((a, b) => FINDING_SEVERITIES.indexOf(a.severity) - FINDING_SEVERITIES.indexOf(b.severity));

export async function sessionSummary(d: SummaryDeps, at: { sessionId: string; stepRunId: string }): Promise<SessionSummary> {
  const { db } = d;
  const uses = new Map(readSnapshot(db, requireSessionRow(db, at.sessionId).snapshot).workflow.steps.map((s) => [s.id, s.uses]));
  const files = await d.files(at.sessionId);
  const steps = db.prepare(STEPS_SQL).all<StepRow>(at.sessionId, at.stepRunId);
  return {
    steps: steps.map((s) => ({ id: s.id, uses: uses.get(s.id) ?? '', runs: s.runs, state: s.state, reason: s.reason })),
    checks: checksOf(db, steps.filter((s) => uses.get(s.id) === 'check')),
    changeRequests: db.prepare(REQUESTS_SQL).all<{ comment: string }>(at.sessionId).map((r) => r.comment),
    findings: findingsOf(d, at.sessionId),
    files,
    lessons: files?.length ? await d.lessons(at.sessionId, files.map((f) => f.path)) : [],
    onCard: db.prepare('SELECT 1 FROM board_link WHERE session_id = ? LIMIT 1').get(at.sessionId) !== undefined,
  };
}
