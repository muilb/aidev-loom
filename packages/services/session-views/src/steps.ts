// @aidev/service-session-views (steps) — `session.steps` (F03 R2, plan F03 Phase 2 §2): dải bước của màn session.
// Chỉ đọc: snapshot (qua `readSnapshot` của API công khai lõi, INV-04), step run mới nhất của mỗi bước, `loop_counters`,
// bản ghi `decisions` của bước `decide` (giá trị lưu, không tính lại, AC-03-09). Mỗi truy vấn ≤ số bước (INV-11).
import {
  DecisionLabelSchema, SESSION_STEPS_MAX,
  type ApiOutput, type Db, type StepRunState, type StepView, type WorkflowStep,
} from '@aidev/contracts';
import { judgeNote, readSnapshot, requireSessionRow, type KernelRouter, type KernelServices } from '@aidev/kernel';

interface RunRow {
  id: string;
  stepId: string;
  attempt: number;
  state: StepRunState;
  startedAt: number | null;
  endedAt: number | null;
}

// Step run mới nhất của mỗi bước: id tăng theo thời gian tạo (cùng cách `flow.ts` đọc gốc template `steps.*`).
const LATEST_SQL = `SELECT id, step_id AS stepId, attempt, state, started_at AS startedAt, ended_at AS endedAt FROM step_runs
  WHERE id IN (SELECT MAX(id) FROM step_runs WHERE session_id = ? GROUP BY step_id)`;
const COUNTERS_SQL = 'SELECT from_step_id AS f, to_step_id AS t, count FROM loop_counters WHERE session_id = ?';
const DECISION_SQL = 'SELECT label, probability FROM decisions WHERE step_run_id = ? ORDER BY id DESC LIMIT 1';

type Loop = NonNullable<StepView['loop']>;

/**
 * `↺ n/max` của bước đích (F03 R2, R12): cạnh `on_fail.goto` của bước khác trỏ về bước này; `max` = `max_attempts`
 * (không tính lần chạy đầu, Owner 2026-12-17), `count` = `loop_counters` (0 khi chưa goto lần nào). Nhiều cạnh về cùng
 * một bước: lấy cạnh đã goto nhiều nhất, hoà thì cạnh của bước đứng sau trong snapshot.
 */
function loopsOf(steps: readonly WorkflowStep[], counters: readonly { f: string; t: string; count: number }[]): Map<string, Loop> {
  const out = new Map<string, Loop>();
  for (const s of steps) {
    const onFail = s.on_fail;
    if (onFail === undefined || typeof onFail === 'string') continue;
    const count = counters.find((c) => c.f === s.id && c.t === onFail.goto)?.count ?? 0;
    const prev = out.get(onFail.goto);
    if (!prev || count >= prev.count) out.set(onFail.goto, { count, max: onFail.max_attempts });
  }
  return out;
}

/** Nhãn + xác suất của bản ghi `decisions` mới nhất của step run (nguyên giá trị lưu; nhãn lỗi / vắng → null). */
function decisionOf(db: Db, stepRunId: string): StepView['decision'] {
  const r = db.prepare(DECISION_SQL).get<{ label: string | null; probability: number | null }>(stepRunId);
  const label = DecisionLabelSchema.safeParse(r?.label);
  return r && label.success ? { label: label.data, probability: r.probability } : null;
}

function viewOf(db: Db, step: WorkflowStep, run: RunRow | undefined, loop: Loop | undefined): StepView {
  const ended = run?.startedAt != null && run.endedAt != null;
  return {
    stepId: step.id,
    uses: step.uses,
    // Bước `policy` khai báo tay bị validate chặn (02 §3.8 quy tắc 6, `policy_manual`) → mọi `policy` trong snapshot là kernel chèn.
    auto: step.uses === 'policy',
    state: run?.state ?? 'not_started',
    attempts: run?.attempt ?? 0,
    durationMs: ended ? Math.max(0, (run.endedAt ?? 0) - (run.startedAt ?? 0)) : null,
    lastStepRunId: run?.id ?? null,
    loop: loop ?? null,
    decision: step.uses === 'decide' && run ? decisionOf(db, run.id) : null,
    ...(run ? judgeNote(db, step, run.id) : {}),
  };
}

/** `session.steps`: một dòng mỗi bước của snapshot, đúng thứ tự (≤ `SESSION_STEPS_MAX`). */
export function sessionSteps(services: KernelServices, sessionId: string): ApiOutput<'session.steps'> {
  const db = services.db;
  const row = requireSessionRow(db, sessionId);
  const steps = readSnapshot(db, row.snapshot).workflow.steps.slice(0, SESSION_STEPS_MAX);
  const runs = new Map(db.prepare(LATEST_SQL).all<RunRow>(sessionId).map((r) => [r.stepId, r]));
  const loops = loopsOf(steps, db.prepare(COUNTERS_SQL).all<{ f: string; t: string; count: number }>(sessionId));
  return { items: steps.map((s) => viewOf(db, s, runs.get(s.id), loops.get(s.id))) };
}

/** Đăng ký query `session.steps` (F03 R2): chỉ cần DB. */
export function registerStepsViewHandlers(router: KernelRouter): void {
  router.handle('session.steps', ({ sessionId }) => sessionSteps(router.services, sessionId));
}
