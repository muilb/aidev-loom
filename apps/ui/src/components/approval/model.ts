// Logic thuần của thẻ duyệt (F09 §5): dòng Jev (R10), dòng base (R13), tóm tắt diff / checks (R16), vấn đề (R15), kiểm nhận xét trước khi
// gửi `approval.decide` (cùng luật với contracts: comment bắt buộc với request_changes / reject, override ≥ 10 ký tự).
import { MIN_REASON_CHARS, type ApprovalDecision, type ApprovalPayload, type BaseStatus, type CheckRunView, type DiffFileView, type FindingView, type StepView } from '@aidev/contracts';

export type ReviewPayload = Extract<ApprovalPayload, { kind: 'plan' | 'changes' }>;
export type PolicyPayload = Extract<ApprovalPayload, { kind: 'policy_override' }>;
export type InputPayload = Extract<ApprovalPayload, { kind: 'input' }>;
export type DecisionPayload = Extract<ApprovalPayload, { kind: 'decision' }>;
/** Loại approval mà thẻ duyệt vẽ; `input` là `InputCard` (T-09-09), `decision` là `DecisionCard` (T-09-16), `memory_proposal` là Phase 3. */
export type CardPayload = ReviewPayload | PolicyPayload;

/** Số phút chờ trên đầu thẻ (từ lúc tạo approval). */
export function waitingMinutes(createdAt: number, now: number): number {
  return Math.max(0, Math.floor((now - createdAt) / 60_000));
}

/** R10: `p ≥ 0.7` → có thể vượt phạm vi, `p ≤ 0.3` → đúng phạm vi, còn lại không hiện. Chỉ hiển thị (INV-15). */
export const SCOPE_DRIFT_HIGH = 0.7;
export const SCOPE_DRIFT_LOW = 0.3;
export type ScopeVerdict = 'drift' | 'inScope';

export function scopeVerdict(p: number): ScopeVerdict | null {
  if (p >= SCOPE_DRIFT_HIGH) return 'drift';
  if (p <= SCOPE_DRIFT_LOW) return 'inScope';
  return null;
}

/** R13: tối đa 5 file xung đột hiện tên, còn lại "và K file khác" (tính cả `omitted` engine đã bỏ, T-12-77). */
export const BASE_CONFLICTS_SHOWN = 5;

export function baseConflicts(b: BaseStatus): { shown: string[]; more: number } {
  return { shown: b.conflicts.slice(0, BASE_CONFLICTS_SHOWN), more: Math.max(0, b.conflicts.length - BASE_CONFLICTS_SHOWN) + (b.omitted ?? 0) };
}

/** "4 file (+210 −12)": file nhị phân không có số dòng nên không cộng. */
export function diffTotals(files: readonly DiffFileView[], moreFiles: number): { files: number; added: number; deleted: number } {
  let added = 0;
  let deleted = 0;
  for (const f of files) {
    added += f.added ?? 0;
    deleted += f.deleted ?? 0;
  }
  return { files: files.length + moreFiles, added, deleted };
}

/** Lần chạy mới nhất của một bước `check` / `policy` đã chạy (R16); `run` null = engine không còn kết quả. */
export interface StepResult {
  step: StepView;
  run: CheckRunView | null;
}

/** Bước `check` / `policy` đã chạy xong, kèm id lần chạy mới nhất (`session.steps`). */
export function finishedCheckSteps(steps: readonly StepView[]): { step: StepView; stepRunId: string }[] {
  return steps.flatMap((step) => {
    if (step.uses !== 'check' && step.uses !== 'policy') return [];
    if (step.lastStepRunId === null || !['passed', 'failed', 'cancelled'].includes(step.state)) return [];
    return [{ step, stepRunId: step.lastStepRunId }];
  });
}

/** Một check trên thẻ; `staleSha` = commit đã kiểm khi khác commit đang duyệt (R16). */
export interface CheckLine {
  stepId: string;
  name: string;
  passed: boolean;
  staleSha: string | null;
}

/** R16: check của **từng bước**. Bước không đạt mà không có check nào trượt (lỗi trước khi có kết quả) → một dòng mang tên bước. */
export function checkLines(results: readonly StepResult[], headSha: string | null): CheckLine[] {
  return results.flatMap(({ step, run }) => {
    if (step.uses !== 'check') return [];
    const output = run?.uses === 'check' ? run.output : null;
    const staleSha = output !== null && headSha !== null && output.checkedSha !== headSha ? output.checkedSha : null;
    const checks = (output?.results ?? []).map((r) => ({ name: r.name, passed: r.status === 'passed' }));
    if (step.state !== 'passed' && checks.every((c) => c.passed)) checks.push({ name: step.stepId, passed: false });
    return checks.map((c) => ({ stepId: step.stepId, ...c, staleSha }));
  });
}

/** Mở phần chi tiết ở nơi nhúng thẻ (F03: tab Thay đổi / Kiểm tra; màn Cần bạn: mở session). */
export type CardTarget = { kind: 'plan' } | { kind: 'checks' } | { kind: 'diff'; file?: string };

/** Trạng thái finding tính là vấn đề (R15); `marked_resolved` của Jev và `dismissed` không tính. */
export const CONCERN_FINDING_STATES = ['open', 'reopened'] as const satisfies readonly FindingView['state'][];

/** Một vấn đề làm Duyệt thành nút thường (R15), kèm chỗ xem nó. */
export type ApprovalConcern = { target: CardTarget } & (
  | { kind: 'checkFailed' | 'checkStale'; stepId: string; name: string }
  | { kind: 'policy' | 'critical' | 'major'; count: number }
);

/**
 * R15: mọi vấn đề của thẻ. Rỗng → Duyệt là nút chính. Chỉ đổi cách hiện, không chặn gì. Jev (R10) và base (R13) không có
 * trong tham số nên không ảnh hưởng được (INV-15).
 */
export function approvalConcerns(input: { results: readonly StepResult[]; findings: readonly Pick<FindingView, 'severity' | 'state'>[]; headSha: string | null }): ApprovalConcern[] {
  const target: CardTarget = { kind: 'checks' };
  const concerns: ApprovalConcern[] = [];
  for (const { stepId, name, passed, staleSha } of checkLines(input.results, input.headSha)) {
    if (!passed) concerns.push({ kind: 'checkFailed', stepId, name, target });
    else if (staleSha !== null) concerns.push({ kind: 'checkStale', stepId, name, target });
  }
  const violations = input.results.reduce((n, { run }) => n + (run?.uses === 'policy' ? (run.output?.violations.length ?? 0) : 0), 0);
  if (violations > 0) concerns.push({ kind: 'policy', count: violations, target });
  const open = input.findings.filter((f) => (CONCERN_FINDING_STATES as readonly string[]).includes(f.state));
  for (const kind of ['critical', 'major'] as const) {
    const count = open.filter((f) => f.severity === kind).length;
    if (count > 0) concerns.push({ kind, count, target });
  }
  return concerns;
}

/** Nút của thẻ theo loại: thẻ plan / changes có Duyệt / Yêu cầu sửa / Từ chối; thẻ policy có Override / Từ chối. */
export function cardDecisions(p: CardPayload): ApprovalDecision[] {
  if (p.kind === 'policy_override') return ['override', 'reject'];
  return p.onChanges === null ? ['approve', 'reject'] : ['approve', 'request_changes', 'reject'];
}

/** Phím tắt khi thẻ đang focus (spec F09 §5): chỉ chữ thường / hoa không kèm phím bổ trợ. */
export const DECISION_KEYS: Partial<Record<ApprovalDecision, string>> = { approve: 'a', request_changes: 'c', reject: 'r' };

export function decisionForKey(key: string, allowed: readonly ApprovalDecision[]): ApprovalDecision | null {
  const k = key.toLowerCase();
  return allowed.find((d) => DECISION_KEYS[d] === k) ?? null;
}

export type CommentError = 'required' | 'reasonTooShort';

/** Kiểm nhận xét trước khi gửi (engine kiểm lại, 02 §13). */
export function commentError(decision: ApprovalDecision, comment: string): CommentError | null {
  const len = comment.trim().length;
  if ((decision === 'request_changes' || decision === 'reject') && len === 0) return 'required';
  if (decision === 'override' && len < MIN_REASON_CHARS) return 'reasonTooShort';
  return null;
}
