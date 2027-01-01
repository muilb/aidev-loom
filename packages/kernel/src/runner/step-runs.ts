// Bảng `step_runs` (02 §2.3, §10.1) + trạng thái của bước nhiều lượt (chat, F04 R2–R6) lưu trong `output_json`.
// Bước `loop: input` dùng MỘT step run cho cả hội thoại: step run ở `running` trong khi session `waiting(input)`.
import type { AgentChoice, CutOff, Db, StepRunReason, StepRunState, UsageBaseline, WorkflowStep } from '@aidev/contracts';
import type { Emit } from '@aidev/event-log';
import type { KernelServices } from '../services.ts';
import { newId } from '../session/ids.ts';
import type { NothingToReview, StepRunCause } from './step-type.ts';

export interface StepRunRow {
  id: string;
  sessionId: string;
  stepId: string;
  attempt: number;
  iteration: number;
  cause: StepRunCause | null;
  state: StepRunState;
  outputJson: string | null;
  reason: StepRunReason | null;
}

/** Trạng thái hội thoại của bước `loop: input`. */
export interface ChatState {
  /** Số lượt hội thoại đã xong (lượt 1 = yêu cầu của session). */
  turns: number;
  /** Tin nhắn `input.submit` chờ lượt sau. */
  pendingInput: string | null;
  /** Tin gửi gần nhất là tin thứ mấy (1 = yêu cầu của session). Không suy từ `turns` được: lượt bị Dừng không tăng `turns`. */
  messageNo: number;
  /** Agent do `chat.setAgent` chọn (F04 R6); null = theo snapshot. */
  agent: AgentChoice | null;
  /** Phiên SDK đang dùng + mốc usage cộng dồn (02 §5): lượt sau trừ mốc. */
  sdk: { provider: string; sessionId: string; baseline: UsageBaseline } | null;
  lastFinalText: string | null;
}

export const EMPTY_CHAT: ChatState = { turns: 0, pendingInput: null, messageNo: 1, agent: null, sdk: null, lastFinalText: null };

const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
const COLS = `id, session_id AS sessionId, step_id AS stepId, attempt, iteration, cause, state, output_json AS outputJson, reason`;

export function readStepRun(db: Db, id: string): StepRunRow | undefined {
  return db.prepare(`SELECT ${COLS} FROM step_runs WHERE id = ?`).get<StepRunRow>(id);
}

/** Step run mới nhất của một bước trong session. */
export function latestStepRun(db: Db, sessionId: string, stepId: string): StepRunRow | undefined {
  return db.prepare(`SELECT ${COLS} FROM step_runs WHERE session_id = ? AND step_id = ? ORDER BY id DESC LIMIT 1`).get<StepRunRow>(sessionId, stepId);
}

export function chatState(row: StepRunRow | undefined): ChatState {
  if (!row?.outputJson) return { ...EMPTY_CHAT };
  const v = JSON.parse(row.outputJson) as Partial<ChatState>;
  return { ...EMPTY_CHAT, ...v };
}

export function writeChatState(db: Db, stepRunId: string, s: ChatState): void {
  db.prepare('UPDATE step_runs SET output_json = ? WHERE id = ?').run(JSON.stringify(s), stepRunId);
}

/** Tạo step run `running` + event `step_started` (trong transaction của người gọi). */
export function startStepRun(
  services: KernelServices, emit: Emit,
  r: { sessionId: string; stepId: string; iteration: number; cause: StepRunCause; causeStepRunId?: string | null; output?: unknown },
): StepRunRow {
  const db = services.db;
  const prev = db.prepare('SELECT COUNT(*) AS n FROM step_runs WHERE session_id = ? AND step_id = ?').get<{ n: number }>(r.sessionId, r.stepId)?.n ?? 0;
  const id = newId(services.now());
  db.prepare(
    `INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, cause, cause_step_run_id, state, started_at, output_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'running', ?, ?)`,
  ).run(id, r.sessionId, r.stepId, prev + 1, r.iteration, r.cause, r.causeStepRunId ?? null, services.now(), r.output === undefined ? null : JSON.stringify(r.output));
  db.prepare('UPDATE sessions SET current_step_id = ?, updated_at = ? WHERE id = ?').run(r.stepId, services.now(), r.sessionId);
  emit({ type: 'step_started', actor: 'system', sessionId: r.sessionId, payload: { stepRunId: id, stepId: r.stepId, attempt: prev + 1, cause: r.cause } });
  const row = readStepRun(db, id);
  if (!row) throw new Error('kernel: step run vừa tạo không đọc lại được');
  return row;
}

/** Kết thúc step run (không quay lại, 02 §2.3) + event `step_finished`. */
export function finishStepRun(
  services: KernelServices, emit: Emit, row: StepRunRow, state: 'passed' | 'failed' | 'cancelled' | 'skipped',
  o: { reason?: StepRunReason; output?: unknown } = {},
): void {
  // Cột `checked_sha` (INV-06, F08 R3; T-08-05, T-08-08): output có `checkedSha` (bước `check` / `policy`) → ghi cột.
  const sha = (o.output as { checkedSha?: unknown } | null | undefined)?.checkedSha;
  services.db
    .prepare(`UPDATE step_runs SET state = ?, reason = ?, ended_at = ?, output_json = COALESCE(?, output_json), checked_sha = COALESCE(?, checked_sha)
               WHERE id = ? AND state IN ('pending', 'running')`)
    .run(state, o.reason ?? null, services.now(), o.output === undefined ? null : JSON.stringify(o.output), typeof sha === 'string' && SHA.test(sha) ? sha : null, row.id);
  emit({
    type: 'step_finished', actor: 'system', sessionId: row.sessionId,
    payload: { stepRunId: row.id, stepId: row.stepId, state, ...(o.reason ? { reason: o.reason } : {}) },
  });
}

/** Step run còn mở của session đã `cancelled`; `sessionId` null = mọi session. */
export function openCancelledRuns(db: Db, sessionId: string | null = null): StepRunRow[] {
  return db
    .prepare(`SELECT ${COLS} FROM step_runs WHERE state IN ('pending', 'running')
                AND session_id IN (SELECT id FROM sessions WHERE state = 'cancelled' AND id = COALESCE(?, id)) LIMIT 500`)
    .all<StepRunRow>(sessionId);
}

/**
 * Đóng step run còn mở của session đã `cancelled` (F03 R8): runner gọi khi bước dừng hoặc quá hạn, recover gọi cho mọi
 * session (engine tắt trước khi bước dừng). Trả số step run đã đóng.
 */
export function closeCancelledRuns(services: KernelServices, sessionId: string | null = null): number {
  const rows = openCancelledRuns(services.db, sessionId);
  if (rows.length > 0) services.events.transact((emit) => rows.forEach((r) => finishStepRun(services, emit, r, 'cancelled')));
  return rows.length;
}

/**
 * `id` rồi lần lượt các step run mà nó nối tiếp qua `resume` / `retry_transient` (cùng bước, cùng iteration), mới trước.
 * Tối đa 1 000 lần.
 */
export function resumeChain(db: Db, id: string): { id: string; cause: StepRunCause | null }[] {
  return db.prepare(
    `WITH RECURSIVE chain(id, cause, up, n) AS (
       SELECT id, cause, cause_step_run_id, 1 FROM step_runs WHERE id = ?
       UNION ALL
       SELECT p.id, p.cause, p.cause_step_run_id, n + 1 FROM chain JOIN step_runs p ON p.id = chain.up
         WHERE chain.cause IN ('resume', 'retry_transient') AND n < 1000
     ) SELECT id, cause FROM chain ORDER BY n`,
  ).all<{ id: string; cause: StepRunCause | null }>(id);
}

/**
 * Step run `goto` mà `sr` nối tiếp qua chuỗi `resume` / `retry_transient`. Step run chạy lại sau khởi động lại hay sau lỗi
 * tạm vẫn nhận feedback của lần goto (02 §3.7, INV-18). Không có → null.
 */
export function gotoOrigin(db: Db, sr: StepRunRow): string | null {
  const origin = resumeChain(db, sr.id).at(-1);
  return origin?.cause === 'goto' ? origin.id : null;
}

/** Bước tự chấm thay đổi: `review`, và `agent` có `fail_when` (F06 R18). */
export const isJudge = (s: WorkflowStep): boolean => s.uses === 'review' || (s.uses === 'agent' && s.fail_when !== undefined);

const CUT_OFF: Readonly<Record<string, CutOff>> = { timeout: 'timeout', transient: 'network', internal: 'died' };

/**
 * Lần chạy của bước tự chấm hỏng mà không có kết quả thì vì sao, và lần này có phải chạy lại vì lần trước như vậy không (F07 R3b). Đọc từ
 * dữ liệu đã ghi nên đúng cả với session cũ. Không khởi động được cũng là `internal` nhưng `reason` là `config_error`, không vào đây.
 */
export function judgeNote(db: Db, step: WorkflowStep, stepRunId: string): { cutOff?: CutOff; rerun?: true } {
  if (!isJudge(step)) return {};
  const r = db.prepare(
    `SELECT cause, CASE WHEN state = 'failed' AND reason = 'step_failed' AND output_json IS NULL THEN
       (SELECT error_code FROM agent_turns WHERE step_run_id = step_runs.id AND error_code IN ('timeout', 'transient', 'internal') ORDER BY id DESC LIMIT 1) END AS code
     FROM step_runs WHERE id = ?`,
  ).get<{ cause: string | null; code: string | null }>(stepRunId);
  const cutOff = r?.code ? CUT_OFF[r.code] : undefined;
  return { ...(cutOff ? { cutOff } : {}), ...(r?.cause === 'retry_transient' ? { rerun: true } : {}) };
}

/** Bước `review` không có gì để xem (F07 R1e). */
export const isEmptyReview = (step: Pick<WorkflowStep, 'uses'> | undefined, reason: string | null): reason is NothingToReview =>
  step?.uses === 'review' && (reason === 'no_changes' || reason === 'dirty_tree');

/** Step run `origin` (xem {@link gotoOrigin}) chạy lại vì bước `review` không có gì để xem → lý do; vì chuyện khác → null. */
export function fromEmptyReview(db: Db, steps: readonly WorkflowStep[], origin: string | null): NothingToReview | null {
  const by = origin === null ? undefined : db.prepare('SELECT f.step_id AS stepId, f.reason AS reason FROM step_runs r JOIN step_runs f ON f.id = r.cause_step_run_id WHERE r.id = ?').get<{ stepId: string; reason: string | null }>(origin);
  return by !== undefined && isEmptyReview(steps.find((s) => s.id === by.stepId), by.reason) ? by.reason : null;
}
