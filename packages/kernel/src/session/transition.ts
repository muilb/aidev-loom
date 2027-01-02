// Đổi `sessions.state` — đường DUY NHẤT (INV-01): `assertTransition` + UPDATE + event `session_state` trong một
// transaction (INV-03). Rời `running` → xoá lease cùng transaction (nhả slot, INV-05; 02 §14.1).
import {
  ApiFailure, TERMINAL_STATES, type PauseReason, TransitionError, apiError, assertTransition, type SessionFailReason, type SessionState,
  type WaitingFor,
} from '@aidev/contracts';
import type { Emit } from '@aidev/event-log';
import type { KernelServices } from '../services.ts';
import { type SessionRow, requireSessionRow } from './repo.ts';
import { runtimeOf } from './runtime.ts';

export interface TransitionOptions {
  waitingFor?: WaitingFor;
  reason?: SessionFailReason;
  resumable?: boolean;
  /** Thêm vào payload của `session_state` (ví dụ `{cause: 'cancel_turn'}`). */
  detail?: Record<string, unknown>;
  actor?: 'user' | 'system';
  /** Lý do khi tới `paused` (ghi `pause_reason` cùng transaction; vắng = `user`). `queued → paused` chỉ với `app_quit`. */
  pauseReason?: PauseReason;
  /** Chỉ chuyển khi state hiện tại thuộc danh sách này; khác → `conflict`. */
  from?: readonly SessionState[];
}

/** Đổi `TransitionError` (contracts) thành lỗi API `conflict` (02 §13, AC-03-06). */
export function conflict(err: unknown): never {
  if (err instanceof TransitionError) throw new ApiFailure(apiError('conflict', err.message, { reason: 'state' }));
  throw err;
}

/** Chạy BÊN TRONG `events.transact` (dùng chung transaction của lệnh gọi). Trả dòng trước khi đổi. */
export function transitionIn(services: KernelServices, emit: Emit, id: string, to: SessionState, o: TransitionOptions = {}): SessionRow {
  const row = requireSessionRow(services.db, id);
  if (o.from && !o.from.includes(row.state)) {
    throw new ApiFailure(apiError('conflict', `session ${id} đang ${row.state}`, { reason: 'state' }));
  }
  try {
    assertTransition(row.state, to, {
      resumable: row.resumable === 1,
      ...(o.waitingFor !== undefined ? { waitingFor: o.waitingFor } : {}),
      ...(o.pauseReason !== undefined ? { pauseReason: o.pauseReason } : {}),
    });
  } catch (err) {
    conflict(err);
  }
  const now = services.now();
  const reason = to === 'failed' ? (o.reason ?? 'internal_error') : null;
  const resumable = to === 'failed' ? (o.resumable ?? false) : to === 'paused';
  // `pause_reason` chỉ có giá trị khi `paused`: ghi khi vào, xoá khi rời (02 §10.1).
  const pauseReason = to === 'paused' ? (o.pauseReason ?? 'user') : null;
  services.db
    .prepare(
      `UPDATE sessions SET state = ?, state_reason = ?, waiting_for = ?, resumable = ?, updated_at = ?,
         ended_at = ?, pause_reason = ? WHERE id = ?`,
    )
    .run(to, reason, o.waitingFor ?? null, resumable ? 1 : 0, now, TERMINAL_STATES.includes(to) ? now : null, pauseReason, id);
  if (row.state === 'running') services.db.prepare('DELETE FROM leases WHERE session_id = ?').run(id);
  emit({
    type: 'session_state', actor: o.actor ?? 'system', sessionId: id,
    payload: { from: row.state, to, ...(reason ? { reason } : {}), ...(o.waitingFor ? { waitingFor: o.waitingFor } : {}), ...(o.detail ?? {}) },
  });
  if (to === 'failed' || to === 'succeeded') runtimeOf(services)?.notes?.ended(emit, id);
  return row;
}

export function transition(services: KernelServices, id: string, to: SessionState, o: TransitionOptions = {}): SessionRow {
  return services.events.transact((emit) => transitionIn(services, emit, id, to, o));
}
