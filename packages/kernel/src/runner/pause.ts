// `session.pause` (F03 R1, F16 R18, 02 §2.2): `running` → đánh dấu, runner chuyển `paused` ở ranh giới bước (bước đang
// chạy không bị huỷ; nhả slot + lease khi chuyển). `queued` → `paused` ngay và rời hàng đợi chỉ khi thoát app
// (`reason: 'app_quit'`); `queued` với `user` / không lý do, `waiting`, `paused`, trạng thái cuối → `conflict`.
// `pause_reason` ghi cùng transaction chuyển state (`transitionIn`), xoá khi rời `paused`.
import { ApiFailure, apiError, type ApiParsedInput } from '@aidev/contracts';
import type { KernelServices } from '../services.ts';
import { requireSessionRow } from '../session/repo.ts';
import type { KernelRuntime } from '../session/runtime.ts';
import { transitionIn } from '../session/transition.ts';
import type { SessionEngine } from './engine.ts';

function conflict(message: string, reason: string): never {
  throw new ApiFailure(apiError('conflict', message, { reason }));
}

export function pauseSession(engine: SessionEngine, services: KernelServices, rt: KernelRuntime, input: ApiParsedInput<'session.pause'>) {
  const reason = input.reason ?? 'user';
  let marked = false;
  services.events.transact((emit) => {
    const row = requireSessionRow(services.db, input.sessionId);
    if (row.state === 'queued') {
      // `assertTransition` từ chối `queued → paused` khi không phải `app_quit` (F03 R1: `queued` chỉ có Huỷ).
      transitionIn(services, emit, row.id, 'paused', {
        actor: 'user', from: ['queued'], ...(input.reason ? { pauseReason: input.reason } : {}), detail: { cause: 'pause', pauseReason: reason },
      });
      return;
    }
    if (row.state !== 'running') conflict(`session ${row.id} không tạm dừng được (đang ${row.state})`, 'state');
    marked = engine.runner.pause(row.id, reason);
    if (marked) return;
    // Không có lượt nào chạy ở engine này: session của executor khác → conflict; còn lại (vừa xong bước, engine đang
    // tắt) đã ở ranh giới bước → `paused` ngay.
    const lease = services.db.prepare('SELECT executor_id AS executorId FROM leases WHERE session_id = ?').get<{ executorId: string }>(row.id);
    if (lease && lease.executorId !== rt.executorId) conflict(`session ${row.id} đang chạy ở executor khác`, 'executor');
    transitionIn(services, emit, row.id, 'paused', { actor: 'user', from: ['running'], pauseReason: reason, detail: { cause: 'pause', pauseReason: reason } });
  });
  // Chờ ranh giới bước không có event nào: đẩy `pausePending` cho cây / cửa sổ khác (F03 R1).
  if (marked) return { session: engine.refresh(input.sessionId) ?? engine.detail(input.sessionId) };
  return { session: engine.detail(input.sessionId) };
}
