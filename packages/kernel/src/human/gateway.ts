// `ctx.human` (F09, T-09-02): bước xin duyệt / hỏi người qua `ReviewPort`; phần ghi của dịch vụ chỉ chạy khi runner
// settle kết quả `waiting` của bước (cùng transaction `running → waiting`, INV-03). Dấu chờ `{humanWait}` lưu ở
// `output_json` của step run đang chờ; khi session chạy lại, lõi áp quyết định vào step run đó (02 §9, F09 R2, R3):
// approve / override / submit → `passed`, `request_changes` → goto `on_changes` (cause `request_changes`), `reject` →
// `failed: approval_rejected` (không đụng worktree, AC-09-03).
// Approval `policy_override` (T-08-08): override → `passed` với output `PolicyStepOutput`, reject → `failed: policy_violation`.
import { PolicyOverrideApprovalPayloadSchema, type Db, type Finding, type HumanGateway, type HumanOutcome, type StepResult, type WorkflowStep } from '@aidev/contracts';
import type { Emit } from '../events/index.ts';
import { gotoStep, settleStep } from '../runner/flow.ts';
import { runReviewWrite, type FindingsPort, type ReviewWrite } from '../runner/findings.ts';
import { emitPolicyResult } from '../runner/result-events.ts';
import type { ApprovalRequest } from './port.ts';
import type { Snapshot } from '../runner/snapshot.ts';
import { finishStepRun, latestStepRun, type StepRunRow } from '../runner/step-runs.ts';
import type { StepRunCause, StepType } from '../runner/step-type.ts';
import type { KernelServices } from '../services.ts';
import { requireSessionRow, type SessionRow } from '../session/repo.ts';
import { transitionIn } from '../session/transition.ts';
import { applyHumanIn } from './apply.ts';
import type { ReviewPort } from './port.ts';

/** `max_attempts` mặc định của "Yêu cầu sửa" (F09 R2): sửa được 3 lần, lần thứ 4 hết lượt → như `stop`. */
export const REQUEST_CHANGES_MAX_ATTEMPTS = 3;
/** Trần `ctx.humanFeedback.comment` (UTF-8). */
export const HUMAN_FEEDBACK_MAX_BYTES = 8 * 1024;

/** Approval `policy_override` (F08 R10): commit đã kiểm + vi phạm, để áp quyết định thành output của bước. */
const PolicyWaitSchema = PolicyOverrideApprovalPayloadSchema.pick({ checkedSha: true, violations: true });
type PolicyWait = ReturnType<typeof PolicyWaitSchema.parse>;

interface HumanWait {
  token: string;
  waitFor: 'approval' | 'input';
  onChanges?: string;
  policy?: PolicyWait;
}

/** Vi phạm policy → finding nguồn `policy` (F08 R3b); heuristic → mức thấp hơn. */
const policyFindings = (p: PolicyWait): Finding[] =>
  p.violations.map((v) => ({ file: v.file, line: null, severity: v.heuristic ? 'minor' : 'major', message: `${v.rule}: ${v.detail}`, source: 'policy' }));
interface Pending extends HumanWait {
  write: ReviewWrite;
}

// Yêu cầu bước vừa gửi, chờ runner settle (theo step run). Không lưu DB: bước chưa trả `waiting` thì không có gì ghi.
const pendings = new WeakMap<KernelServices, Map<string, Pending>>();

function pendingOf(services: KernelServices): Map<string, Pending> {
  let m = pendings.get(services);
  if (!m) pendings.set(services, (m = new Map()));
  return m;
}

export function createHumanGateway(services: KernelServices, port: ReviewPort, at: { sessionId: string; stepRunId: string }): HumanGateway {
  const hold = (p: Omit<Pending, 'token' | 'write'>, req: Parameters<ReviewPort['newApproval']>[1]) => {
    const { approvalId, write } = port.newApproval(at, req);
    pendingOf(services).set(at.stepRunId, { ...p, token: approvalId, write });
    return { status: 'waiting' as const, waitFor: p.waitFor, token: approvalId };
  };
  const policyOf = (req: ApprovalRequest) => {
    const p = req.kind === 'policy_override' ? PolicyWaitSchema.safeParse(req.payload) : null;
    return p?.success ? { policy: p.data } : {};
  };
  return {
    requestApproval: (req) => hold({ waitFor: 'approval', ...(req.onChanges ? { onChanges: req.onChanges } : {}), ...policyOf(req) }, { type: 'approval', ...req }),
    requestInput: (req) => hold({ waitFor: 'input' }, { type: 'input', ...req }),
    outcome: (token) => port.outcome(token),
  };
}

/** Lấy (và bỏ) yêu cầu chờ người của step run; runner gọi ngay sau `run` để không sót. */
export function takeHumanWait(services: KernelServices, stepRunId: string): Pending | undefined {
  const m = pendings.get(services);
  const p = m?.get(stepRunId);
  m?.delete(stepRunId);
  return p;
}

/**
 * Bước trả `waiting` khớp yêu cầu đã gửi qua gateway: dấu chờ + phần ghi của dịch vụ + `running → waiting` (nhả slot)
 * trong transaction của runner. `false` = không phải chờ người của gateway → runner settle như thường.
 */
export function settleHumanWait(
  services: KernelServices, emit: Emit, sr: StepRunRow, result: StepResult, p: Pending | undefined, findings?: FindingsPort,
): boolean {
  if (!p || result.status !== 'waiting' || result.token !== p.token || result.waitFor !== p.waitFor) return false;
  const wait: HumanWait = { token: p.token, waitFor: p.waitFor, ...(p.onChanges ? { onChanges: p.onChanges } : {}), ...(p.policy ? { policy: p.policy } : {}) };
  services.db.prepare('UPDATE step_runs SET output_json = ? WHERE id = ?').run(JSON.stringify({ humanWait: wait }), sr.id);
  if (p.policy) emitPolicyResult(emit, sr, p.policy);
  // Vi phạm policy vào bảng `findings` nguồn `policy` cùng transaction (02 §10.3, F08 R3b).
  if (p.policy && findings) runReviewWrite(services.db, emit, findings.applyFindings(sr, policyFindings(p.policy), 'full'));
  applyHumanIn(services, emit, {
    sessionId: sr.sessionId, write: p.write, session: p.waitFor === 'approval' ? 'waiting_approval' : 'waiting_input', actor: 'system',
  });
  return true;
}

/**
 * `SessionDetail.pendingApprovalId` (F03 R3): approval mà session `waiting(approval | input)` đang chờ — dấu chờ của step
 * run mới nhất ở bước hiện tại, chưa có quyết định. Trạng thái khác / đã quyết (chờ chạy lại) → `null`. `waiting_for` chỉ
 * khác null khi `waiting` (`transitionIn` xoá khi chuyển state).
 */
export function pendingApprovalOf(db: Db, port: ReviewPort, row: SessionRow): string | null {
  if ((row.waitingFor !== 'approval' && row.waitingFor !== 'input') || row.currentStepId === null) return null;
  const sr = latestStepRun(db, row.id, row.currentStepId);
  const wait = sr ? humanWaitOf(sr) : null;
  return wait && port.outcome(wait.token) === null ? wait.token : null;
}

function humanWaitOf(sr: StepRunRow): HumanWait | null {
  if (sr.state !== 'running' || !sr.outputJson) return null;
  const w = (JSON.parse(sr.outputJson) as { humanWait?: Partial<HumanWait> } | null)?.humanWait;
  if (typeof w?.token !== 'string' || (w.waitFor !== 'approval' && w.waitFor !== 'input')) return null;
  const policy = w.policy === undefined ? undefined : PolicyWaitSchema.parse(w.policy);
  return { token: w.token, waitFor: w.waitFor, ...(typeof w.onChanges === 'string' ? { onChanges: w.onChanges } : {}), ...(policy ? { policy } : {}) };
}

/** `max_attempts` của cặp (approval, `on_changes`): `on_fail.goto` cùng đích của bước approval, vắng → 3. */
function maxChanges(step: WorkflowStep, to: string): number {
  const f = step.on_fail;
  return typeof f === 'object' && f.goto === to ? f.max_attempts : REQUEST_CHANGES_MAX_ATTEMPTS;
}

export interface HumanResume {
  row: SessionRow;
  snap: Snapshot;
  step: WorkflowStep;
  sr: StepRunRow;
  type: StepType;
}

/**
 * Session chạy lại tới step run đang chờ người: áp quyết định (một transaction). Trả `null` nếu step run không chờ người
 * (runner chạy bước như thường), `true` nếu runner chạy tiếp bước kế. Chưa có quyết định → về lại `waiting`.
 */
export function resumeHumanWait(services: KernelServices, port: ReviewPort, s: HumanResume): boolean | null {
  const wait = humanWaitOf(s.sr);
  if (!wait) return null;
  const out: HumanOutcome | null = port.outcome(wait.token);
  return services.events.transact((emit) => {
    const id = s.row.id;
    if (requireSessionRow(services.db, id).state !== 'running') return false;
    if (!out) {
      transitionIn(services, emit, id, 'waiting', { waitingFor: wait.waitFor, from: ['running'] });
      return false;
    }
    const base = { approvalId: wait.token, decision: out.decision };
    const passed = (output: unknown) =>
      settleStep(services, emit, { row: s.row, snap: s.snap, step: s.step, sr: s.sr, result: { status: 'passed', output }, type: s.type, findings: undefined });
    switch (out.decision) {
      case 'approve':
        return passed(base);
      case 'override':
        // F08 R10: output `PolicyStepOutput` (+ cột `checked_sha`, cổng `git.pr`); event `policy_override` do dịch vụ ghi.
        return passed(wait.policy ? { ...wait.policy, overridden: true } : { ...base, reason: out.reason });
      case 'submit':
        return passed(out.values);
      case 'reject':
        if (wait.policy) {
          // 02 §8.2: Từ chối → `failed: policy_violation`, resume được (từ bước agent nếu muốn agent sửa).
          finishStepRun(services, emit, s.sr, 'failed', { reason: 'policy_violation', output: { ...wait.policy, overridden: false } });
          transitionIn(services, emit, id, 'failed', { reason: 'policy_violation', resumable: true, from: ['running'], detail: { stepReason: 'policy_violation' } });
          return false;
        }
        finishStepRun(services, emit, s.sr, 'failed', { reason: 'approval_rejected', output: { ...base, comment: out.comment } });
        transitionIn(services, emit, id, 'failed', { reason: 'approval_rejected', from: ['running'], detail: { stepReason: 'approval_rejected' } });
        return false;
      case 'request_changes': {
        finishStepRun(services, emit, s.sr, 'failed', { reason: 'step_failed', output: { ...base, comment: out.comment } });
        const to = wait.onChanges;
        if (to && gotoStep(services, emit, s.snap, { from: s.sr, to, max: maxChanges(s.step, to), cause: 'request_changes' })) return true;
        // Không có `on_changes` / hết lượt → như `stop` (R2).
        transitionIn(services, emit, id, 'failed', {
          reason: 'step_failed', resumable: s.type.defaults.resumable, from: ['running'], detail: { stepReason: 'step_failed', cause: 'request_changes' },
        });
        return false;
      }
    }
  });
}

/** Cắt chuỗi theo byte UTF-8, không cắt giữa ký tự. */
function clipUtf8(text: string, max: number): string {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length <= max) return text;
  return new TextDecoder().decode(bytes.subarray(0, max)).replace(/\uFFFD$/, '');
}

const PARENT_SQL = `SELECT p.id AS id, p.cause AS cause, p.output_json AS o FROM step_runs c
  JOIN step_runs p ON p.id = c.cause_step_run_id WHERE c.id = ?`;

/**
 * `ctx.humanFeedback` (02 §9, AC-09-02): step run do "Yêu cầu sửa" tạo (hoặc chạy lại nối tiếp nó qua `resume` /
 * `retry_transient`) nhận nhận xét của approval gây ra nó, ≤ 8 KB. Không phải → `undefined`.
 */
export function humanFeedbackOf(db: Db, sr: StepRunRow): { approvalId: string; comment: string } | undefined {
  let cur: { id: string; cause: StepRunCause | null } = sr;
  for (let depth = 0; depth < 1000; depth++) {
    if (cur.cause !== 'request_changes' && cur.cause !== 'resume' && cur.cause !== 'retry_transient') return undefined;
    const up = db.prepare(PARENT_SQL).get<{ id: string; cause: StepRunCause | null; o: string | null }>(cur.id);
    if (!up) return undefined;
    if (cur.cause === 'request_changes') {
      const v = up.o === null ? null : (JSON.parse(up.o) as { approvalId?: unknown; decision?: unknown; comment?: unknown } | null);
      if (v?.decision !== 'request_changes' || typeof v.approvalId !== 'string' || typeof v.comment !== 'string') return undefined;
      return { approvalId: v.approvalId, comment: clipUtf8(v.comment, HUMAN_FEEDBACK_MAX_BYTES) };
    }
    cur = up;
  }
  return undefined;
}
