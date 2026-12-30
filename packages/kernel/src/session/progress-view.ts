// Tiến độ của một session cho bên ngoài lõi (F17 R18, R19; T-17-30): dịch vụ đọc qua đây, không đọc thẳng bảng của lõi.
import {
  type Db, type GitPrOutput, GitPrOutputSchema, type SessionFailReason, type SessionState, type StepRunState, type WaitingFor,
} from '@aidev/contracts';
import { branchOf, PR_OUTPUT_SQL } from './git-view.ts';

/** Một lần chạy của bước `check`. */
export interface CheckRunView {
  stepId: string;
  state: StepRunState;
  /** Commit đã kiểm; `null` = chưa tới lúc biết. */
  checkedSha: string | null;
}

export interface SessionProgressView {
  state: SessionState;
  waitingFor: WaitingFor | null;
  /** Chỉ có nghĩa khi `state` là `failed`. */
  stateReason: SessionFailReason | null;
  /** Id bước đang làm, hoặc bước dừng lại sau cùng. */
  stepId: string | null;
  branch: string | null;
  /** Commit mới nhất của session. */
  commit: string | null;
  /** Theo thứ tự chạy; bước chạy lại thì có nhiều dòng. */
  checkRuns: readonly CheckRunView[];
  /** Kết quả bước `git.pr` mới nhất. */
  pr: GitPrOutput | null;
}

const SESSION = `SELECT state, waiting_for AS waitingFor, state_reason AS stateReason, workspace_json AS workspace, ${PR_OUTPUT_SQL} AS prOutput,
  coalesce(current_step_id, (SELECT step_id FROM step_runs WHERE session_id = sessions.id ORDER BY rowid DESC LIMIT 1)) AS stepId,
  (SELECT head_after FROM step_runs WHERE session_id = sessions.id AND head_after IS NOT NULL ORDER BY rowid DESC LIMIT 1) AS "commit"
  FROM sessions WHERE id = ?`;
const CHECKS = `SELECT step_id AS stepId, state, checked_sha AS checkedSha FROM step_runs WHERE session_id = ? AND step_id IN (
  SELECT json_extract(st.value, '$.id') FROM sessions s JOIN workflow_snapshots w ON w.hash = s.workflow_snapshot,
    json_each(w.workflow_json, '$.workflow.steps') st WHERE s.id = step_runs.session_id AND json_extract(st.value, '$.uses') = 'check')
  ORDER BY rowid`;
type Row = Omit<SessionProgressView, 'branch' | 'checkRuns' | 'pr'> & { workspace: string | null; prOutput: string | null };

function parse(json: string | null): unknown {
  try {
    return json === null ? null : JSON.parse(json);
  } catch {
    return null;
  }
}

/** `null` = không có session. Dữ liệu hỏng của một phần → phần đó là `null`. */
export function readSessionProgress(db: Db, sessionId: string): SessionProgressView | null {
  const row = db.prepare(SESSION).get<Row>(sessionId);
  if (!row) return null;
  const { workspace, prOutput, ...rest } = row;
  return {
    ...rest, branch: branchOf((parse(workspace) as { branch?: unknown } | null)?.branch),
    checkRuns: db.prepare(CHECKS).all<CheckRunView>(sessionId), pr: GitPrOutputSchema.safeParse(parse(prOutput)).data ?? null,
  };
}
