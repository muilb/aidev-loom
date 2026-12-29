// Logic thuần của thẻ duyệt (F09 §5): dòng Jev (R10), dòng base (R13), tóm tắt diff / checks, kiểm nhận xét trước khi
// gửi `approval.decide` (cùng luật với contracts: comment bắt buộc với request_changes / reject, override ≥ 10 ký tự).
import { MIN_REASON_CHARS, type ApprovalDecision, type ApprovalPayload, type BaseStatus, type CheckRunView, type DiffFileView } from '@aidev/contracts';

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

/** R13: tối đa 5 file xung đột hiện tên, còn lại "và K file khác". */
export const BASE_CONFLICTS_SHOWN = 5;

export function baseConflicts(b: BaseStatus): { shown: string[]; more: number } {
  return { shown: b.conflicts.slice(0, BASE_CONFLICTS_SHOWN), more: Math.max(0, b.conflicts.length - BASE_CONFLICTS_SHOWN) };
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

/** Kết quả check của lần chạy `check` mới nhất (tab Kiểm tra có đủ lịch sử). */
export function latestCheckResults(runs: readonly CheckRunView[]): { name: string; passed: boolean }[] {
  const run = runs.find((r) => r.uses === 'check' && r.output !== null);
  if (!run || run.uses !== 'check' || !run.output) return [];
  return run.output.results.map((r) => ({ name: r.name, passed: r.status === 'passed' }));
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
