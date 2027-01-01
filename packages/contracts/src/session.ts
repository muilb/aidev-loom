// Mô hình session (02 §2): 7 state cố định, `waitingFor`, bảng chuyển §2.2 và hàm DUY NHẤT `assertTransition` (INV-01).
// Lý do kết thúc / lý do step run theo 02 §13.
import { z } from 'zod';

/** Id workflow built-in của chat (02 §1, F04 R1). */
export const CHAT_WORKFLOW_ID = 'chat';

export const SESSION_STATES = ['queued', 'running', 'waiting', 'paused', 'succeeded', 'failed', 'cancelled'] as const;
export const SessionStateSchema = z.enum(SESSION_STATES);
export type SessionState = z.infer<typeof SessionStateSchema>;

/** State cuối: không có chuyển nào đi ra (trừ `failed` resumable → `queued`, xem bảng). */
export const TERMINAL_STATES: readonly SessionState[] = ['succeeded', 'failed', 'cancelled'];

/** `waiting` luôn kèm lý do chờ (02 §2.2). */
export const WAITING_FOR = ['approval', 'input', 'children'] as const;
export const WaitingForSchema = z.enum(WAITING_FOR);
export type WaitingFor = z.infer<typeof WaitingForSchema>;

/** `stateReason` của session `failed` — danh sách đóng (02 §13). */
export const SESSION_FAIL_REASONS = [
  'step_failed',
  'policy_violation',
  'budget_exceeded',
  'approval_rejected',
  'approval_expired',
  'agent_auth',
  'agent_quota',
  'agent_model_unavailable',
  'workspace_error',
  'config_error',
  'interrupted',
  'internal_error',
] as const;
export const SessionFailReasonSchema = z.enum(SESSION_FAIL_REASONS);
export type SessionFailReason = z.infer<typeof SessionFailReasonSchema>;

/** `reason` của step run: mọi lý do session + các lý do riêng của bước (02 §13, F06 R5, R7). */
export const STEP_RUN_REASONS = [
  ...SESSION_FAIL_REASONS,
  'template_error',
  'review_invalid',
  'stuck',
  'env_error',
  'decision_uncertain',
  'max_turns',
  'output_limit',
  'output_invalid',
  'provider_auth',
  'no_changes',
  /** F08 R1: worktree bẩn so với HEAD khi tới `check` (thiếu bước `git.commit`). */
  'dirty_tree',
  /** F08 R11: HEAD lúc `git.pr` có commit chưa qua check. */
  'unchecked_commit',
  /** Bước `on_fail: ignore` bị bỏ qua vì lúc tạo session không có agent nào dùng được cho vai trò của nó (02 §7.2). */
  'no_agent',
] as const;
export const StepRunReasonSchema = z.enum(STEP_RUN_REASONS);
export type StepRunReason = z.infer<typeof StepRunReasonSchema>;

/** Vì sao bước tự chấm (`review`, `agent` có `fail_when`) hỏng mà không có kết quả (F07 R3b): hết giờ, mất mạng, tiến trình AI chết. */
export const CutOffSchema = z.enum(['timeout', 'network', 'died']);
export type CutOff = z.infer<typeof CutOffSchema>;
/** Hai trường chung của `session.steps` và `session.reviews`: `cutOff` chỉ có ở lần chạy hỏng mà không có kết quả; `rerun` = lần này chạy lại vì lần trước như vậy. */
export const JUDGE_NOTE = { cutOff: CutOffSchema.optional(), rerun: z.literal(true).optional() };

/** Trạng thái step run (02 §2.3). */
export const STEP_RUN_STATES = ['pending', 'running', 'passed', 'failed', 'skipped', 'cancelled'] as const;
export const StepRunStateSchema = z.enum(STEP_RUN_STATES);
export type StepRunState = z.infer<typeof StepRunStateSchema>;

/** Nguồn của một chuyển: `null` = session mới (dòng "(mới)" của bảng). */
export type TransitionFrom = SessionState | null;

/**
 * Bảng chuyển 02 §2.2 — TOÀN BỘ chuyển hợp lệ (INV-01). Khoá `new` = dòng "(mới)".
 * `failed → queued` chỉ hợp lệ khi `resumable`; `queued → paused` chỉ khi thoát app (`pauseReason: 'app_quit'`, F16 R18) —
 * cả hai kiểm trong `assertTransition`.
 */
export const SESSION_TRANSITIONS: Readonly<Record<SessionState | 'new', readonly SessionState[]>> = {
  new: ['queued'],
  queued: ['running', 'paused', 'failed', 'cancelled'],
  running: ['waiting', 'paused', 'succeeded', 'failed', 'cancelled'],
  waiting: ['queued', 'failed', 'cancelled'],
  paused: ['queued', 'cancelled'],
  failed: ['queued'],
  succeeded: [],
  cancelled: [],
};

export interface TransitionContext {
  /** Cần cho `failed → queued` (resume, 02 §2.5). */
  resumable?: boolean;
  /** Bắt buộc khi tới `waiting`; cấm ở state khác. */
  waitingFor?: WaitingFor;
  /** Lý do dừng (cột `sessions.pause_reason`); `queued → paused` chỉ hợp lệ với `app_quit` (F16 R18, F03 R1). */
  pauseReason?: 'user' | 'app_quit';
}

/** Chuyển không hợp lệ. Engine API trả mã `conflict` (02 §13; F03 AC-03-06). */
export class TransitionError extends Error {
  readonly code = 'conflict' as const;
  readonly from: TransitionFrom;
  readonly to: SessionState;
  constructor(from: TransitionFrom, to: SessionState, detail: string) {
    super(`chuyển trạng thái không hợp lệ ${from ?? '(mới)'} → ${to}: ${detail}`);
    this.name = 'TransitionError';
    this.from = from;
    this.to = to;
  }
}

/** Có trong bảng §2.2 không (chưa xét `resumable` / `waitingFor`). */
export function isListedTransition(from: TransitionFrom, to: SessionState): boolean {
  return SESSION_TRANSITIONS[from ?? 'new'].includes(to);
}

/**
 * Hàm duy nhất kiểm chuyển trạng thái session (INV-01). Ném `TransitionError` (mã `conflict`) khi:
 * - cặp (from, to) không có trong bảng 02 §2.2;
 * - `failed → queued` mà session không `resumable`;
 * - `queued → paused` mà không phải thoát app (`pauseReason` khác `app_quit`);
 * - tới `waiting` mà thiếu `waitingFor`, hoặc có `waitingFor` khi tới state khác.
 */
export function assertTransition(from: TransitionFrom, to: SessionState, ctx: TransitionContext = {}): void {
  if (!isListedTransition(from, to)) throw new TransitionError(from, to, 'không có trong bảng 02 §2.2');
  if (from === 'failed' && to === 'queued' && ctx.resumable !== true) {
    throw new TransitionError(from, to, 'session không resumable');
  }
  if (from === 'queued' && to === 'paused' && ctx.pauseReason !== 'app_quit') {
    throw new TransitionError(from, to, 'chỉ khi thoát app (F16 R18)');
  }
  if (to === 'waiting' && ctx.waitingFor === undefined) throw new TransitionError(from, to, 'thiếu waitingFor');
  if (to !== 'waiting' && ctx.waitingFor !== undefined) throw new TransitionError(from, to, 'waitingFor chỉ dùng cho waiting');
}

/** Session đang giữ slot thực thi: chỉ `running` (INV-05). */
export function holdsSlot(state: SessionState): boolean {
  return state === 'running';
}

/**
 * Session "cần bạn" (badge, hàng Cần bạn — F16 R6, F01 R6): `waiting` vì approval / input, TRỪ chat rảnh
 * (`waiting(input)` của workflow `chat`, F04 R2b).
 */
export function needsUser(s: { state: SessionState; waitingFor: WaitingFor | null; workflowId: string }): boolean {
  if (s.state !== 'waiting' || s.waitingFor === null || s.waitingFor === 'children') return false;
  return !(s.workflowId === CHAT_WORKFLOW_ID && s.waitingFor === 'input');
}
