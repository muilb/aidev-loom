// Việc dở của bước ghi (F06 R7, T-06-59): bước agent ghi file chạy tiếp thì chỉ tính file do chính các lần chạy trước của
// bước đó đổi. Trước mỗi lần chạy, lõi ghi mốc `step_runs.files_before` = file chưa commit lúc đó (đường dẫn → băm nội
// dung). Phần một lần chạy đã đổi = khác biệt giữa mốc của nó và mốc kế tiếp trong session, nên không lẫn file của bước ghi
// đứng trước (chưa commit) hay của bước chạy xen giữa (resume lùi bước).
import { isAgentStep, type Db, type WorkflowStep, type WorkspaceInfo } from '@aidev/contracts';
import type { KernelServices } from '../services.ts';
import { recordedHead } from '../session/resume.ts';
import type { SessionWorktreePort } from '../session/worktree-port.ts';
import { resumeChain, type StepRunRow } from './step-runs.ts';
import { type FileStates, pendingStates } from './workspace.ts';

interface Deps { services: KernelServices; port: SessionWorktreePort; ws: WorkspaceInfo }

const pendingNow = ({ services, port, ws }: Deps, sr: StepRunRow): Promise<FileStates> => pendingStates(port, ws, recordedHead(services.db, sr.sessionId, ws));

/**
 * Ghi mốc trước khi bước agent `workspace-write` chạy. Không đọc được worktree → không có mốc, bước vẫn chạy (bước tự báo
 * lỗi đọc worktree của nó).
 */
export async function markStepFiles(d: Deps, step: WorkflowStep, sr: StepRunRow, onError?: (err: unknown) => void): Promise<void> {
  if (!isAgentStep(step) || step.with.profile !== 'workspace-write') return;
  try {
    const files = JSON.stringify(await pendingNow(d, sr));
    d.services.db.prepare('UPDATE step_runs SET files_before = ? WHERE id = ? AND files_before IS NULL').run(files, sr.id);
  } catch (err) {
    onError?.(err);
  }
}

/** File ở `after` mà `before` không có hoặc có nội dung khác. */
function changedFrom(before: FileStates, after: FileStates): string[] {
  return Object.keys(after).filter((f) => !(f in before) || before[f] !== after[f]);
}

/** Lần chạy đã mở lượt agent mà không có mốc: step run của bản trước T-06-59, hoặc lúc ghi mốc không đọc được worktree. */
const UNMARKED_SQL = `SELECT 1 AS n FROM step_runs r WHERE r.id = ? AND r.files_before IS NULL
  AND EXISTS (SELECT 1 FROM agent_turns t WHERE t.step_run_id = r.id)`;
const MARKS_SQL = `SELECT id, files_before AS files FROM step_runs
  WHERE session_id = ? AND id >= ? AND id <= ? AND files_before IS NOT NULL ORDER BY id`;

/** File mà các lần chạy `earlier` (mới trước) đã đổi, theo mốc; `pending` thay cho mốc của `sr` khi không ghi được. */
function changedByRuns(db: Db, sr: StepRunRow, earlier: readonly string[], pending: FileStates): Set<string> {
  const marks = db.prepare(MARKS_SQL).all<{ id: string; files: string }>(sr.sessionId, earlier.at(-1), sr.id)
    .map((m) => ({ id: m.id, files: JSON.parse(m.files) as FileStates }));
  return new Set(marks.flatMap((m, i) => (earlier.includes(m.id) ? changedFrom(m.files, marks[i + 1]?.files ?? pending) : [])));
}

/**
 * `ctx.workspace.pendingFiles` của `sr`: trong các file chưa commit lúc gọi, file do các lần chạy trước mà nó nối tiếp để
 * lại; không nối tiếp lần nào → rỗng. Có lần chạy không có mốc → mọi file chưa commit (không phân biệt được nên để agent rà
 * lại hết).
 */
export function stepPendingFiles(d: Deps, sr: StepRunRow): () => Promise<readonly string[]> {
  return async () => {
    const { db } = d.services;
    const earlier = resumeChain(db, sr.id).slice(1).map((r) => r.id);
    if (earlier.length === 0) return [];
    const pending = await pendingNow(d, sr);
    const files = Object.keys(pending);
    if (earlier.some((id) => db.prepare(UNMARKED_SQL).get(id))) return files;
    const own = changedByRuns(db, sr, earlier, pending);
    return files.filter((f) => own.has(f));
  };
}
