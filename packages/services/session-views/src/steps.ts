// @aidev/service-session-views (steps) — `session.steps` (F03 R2, plan F03 Phase 2 §2): dải bước của màn session.
// Chỉ đọc: snapshot (qua `readSnapshot` của API công khai lõi, INV-04), step run mới nhất của mỗi bước, `loop_counters`,
// bản ghi `decisions` của bước `decide` (giá trị lưu, không tính lại, AC-03-09). Mỗi truy vấn ≤ số bước (INV-11).
import {
  DecisionLabelSchema, isAgentStep, NOTES_OFF_REASONS, SESSION_STEPS_MAX,
  type ApiOutput, type Db, type StepRunState, type StepView, type WorkflowStep,
} from '@aidev/contracts';
import { judgeNote, readSnapshot, requireSessionRow, type KernelRouter, type KernelServices } from '@aidev/kernel';

interface RunRow {
  id: string;
  stepId: string;
  attempt: number;
  state: StepRunState;
  reason: string | null;
  startedAt: number | null;
  endedAt: number | null;
}

// Step run mới nhất của mỗi bước: id tăng theo thời gian tạo (cùng cách `flow.ts` đọc gốc template `steps.*`).
const LATEST_SQL = `SELECT id, step_id AS stepId, attempt, state, reason, started_at AS startedAt, ended_at AS endedAt FROM step_runs
  WHERE id IN (SELECT MAX(id) FROM step_runs WHERE session_id = ? GROUP BY step_id)`;
const COUNTERS_SQL = 'SELECT from_step_id AS f, to_step_id AS t, count FROM loop_counters WHERE session_id = ?';
const DECISION_SQL = 'SELECT label, probability FROM decisions WHERE step_run_id = ? ORDER BY id DESC LIMIT 1';

const NOTES_SQL = `SELECT type, payload_json AS payload FROM events
  WHERE session_id = ? AND type IN ('memory_noted', 'memory_consolidate_skipped') ORDER BY id`;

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

/** Ghi nhớ tạm của từng step run (F15 R36): bước bị bỏ qua vì sao, hay lưu không hết. Đọc từ event, như tab Sự kiện. */
function notesOf(db: Db, sessionId: string): Map<string, NonNullable<StepView['notes']>> {
  const out = new Map<string, NonNullable<StepView['notes']>>();
  for (const r of db.prepare(NOTES_SQL).all<{ type: string; payload: string }>(sessionId)) {
    const p = JSON.parse(r.payload) as { stepRunId?: string; reason?: string; count?: number; extra?: number };
    const off = NOTES_OFF_REASONS.find((x) => x === p.reason);
    if (p.stepRunId === undefined) continue;
    if (off !== undefined) out.set(p.stepRunId, { off });
    else if (p.extra !== undefined) out.set(p.stepRunId, { saved: p.count ?? 0, extra: p.extra });
  }
  return out;
}

/** Session đã xong mà bước phụ bị ngắt, hoặc chưa tới lượt: app đóng sau khi mọi bước chính đã xong (02 §3.7). Bước của session đã xong luôn có step run, trừ trường hợp này. */
const isCutShort = (state: string, run: RunRow | undefined): boolean => state === 'succeeded' && (run === undefined || run.reason === 'interrupted');

function viewOf(db: Db, step: WorkflowStep, run: RunRow | undefined, loop: Loop | undefined, notes: StepView['notes']): StepView {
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
    ...(notes ? { notes } : {}),
    ...(run?.reason === 'no_agent' && isAgentStep(step) ? { noAgent: step.with.role } : {}),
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
  const notes = notesOf(db, sessionId);
  return {
    items: steps.map((s) => {
      const run = runs.get(s.id);
      return { ...viewOf(db, s, run, loops.get(s.id), notes.get(run?.id ?? '')), ...(s.on_fail === 'ignore' && isCutShort(row.state, run) ? { cutShort: true as const } : {}) };
    }),
  };
}

/** Đăng ký query `session.steps` (F03 R2): chỉ cần DB. */
export function registerStepsViewHandlers(router: KernelRouter): void {
  router.handle('session.steps', ({ sessionId }) => sessionSteps(router.services, sessionId));
}
