// Hàm áp DUY NHẤT cho quyết định của người (F09 plan §2, ADR-014 §2): phần ghi do `service-review` đưa vào + event +
// chuyển state session trong MỘT transaction (INV-03). `running → waiting(approval|input)` nhả slot (lease xoá trong
// `transitionIn`, INV-05); `waiting → queued` (đã trả lời, đi qua scheduler như mọi session — 02 §2.2); `waiting → failed`
// (hết hạn / từ chối). Phần ghi báo `conflict` → rollback cả phần ghi, event lẫn chuyển state (R9).
import { ApiFailure, apiError, type SessionFailReason } from '@aidev/contracts';
import type { Emit } from '../events/index.ts';
import { ReviewConflict, runReviewWrite, type ReviewWrite } from '../runner/findings.ts';
import { finishStepRun, latestStepRun } from '../runner/step-runs.ts';
import type { KernelServices } from '../services.ts';
import { requireSessionRow } from '../session/repo.ts';
import { transitionIn } from '../session/transition.ts';

export type HumanSessionChange = 'waiting_approval' | 'waiting_input' | 'queued' | { failed: SessionFailReason; resumable?: boolean };

export interface HumanApply {
  sessionId: string;
  write: ReviewWrite;
  /** Vắng = chỉ chạy phần ghi (vd. `finding.dismiss`), không đổi state. */
  session?: HumanSessionChange;
  /** Mặc định `user` (quyết định chỉ tới từ người qua UI, INV-10). */
  actor?: 'user' | 'system';
}

function stateConflict(message: string): never {
  throw new ApiFailure(apiError('conflict', message, { reason: 'state' }));
}

/** Chạy BÊN TRONG `events.transact` của người gọi. Phần ghi báo `conflict` → ném `ReviewConflict` (rollback). */
export function applyHumanIn(services: KernelServices, emit: Emit, req: HumanApply): void {
  runReviewWrite(services.db, emit, req.write);
  const s = req.session;
  if (s === undefined) return;
  const actor = req.actor ?? 'user';
  if (s === 'waiting_approval' || s === 'waiting_input') {
    transitionIn(services, emit, req.sessionId, 'waiting', { waitingFor: s === 'waiting_approval' ? 'approval' : 'input', from: ['running'], actor });
    return;
  }
  const row = requireSessionRow(services.db, req.sessionId);
  if (row.state !== 'waiting' || (row.waitingFor !== 'approval' && row.waitingFor !== 'input')) {
    stateConflict(`session ${row.id} không chờ người (đang ${row.state})`);
  }
  if (s === 'queued') {
    transitionIn(services, emit, row.id, 'queued', { from: ['waiting'], actor, detail: { cause: row.waitingFor } });
    return;
  }
  // Step run đang chờ kết thúc cùng transaction: resume chạy bước approval bằng step run mới (R6).
  const sr = row.currentStepId ? latestStepRun(services.db, row.id, row.currentStepId) : undefined;
  if (sr?.state === 'running') finishStepRun(services, emit, sr, 'failed', { reason: s.failed });
  transitionIn(services, emit, row.id, 'failed', {
    reason: s.failed, resumable: s.resumable ?? false, from: ['waiting'], actor, detail: { stepReason: s.failed },
  });
}

/** Một transaction riêng; phần ghi báo `conflict` → lỗi API `conflict` (`reason: decided`), không đổi gì (R9, AC-09-05). */
export function applyHuman(services: KernelServices, req: HumanApply): void {
  try {
    services.events.transact((emit) => applyHumanIn(services, emit, req));
  } catch (err) {
    if (err instanceof ReviewConflict) throw new ApiFailure(apiError('conflict', 'approval đã có quyết định', { reason: 'decided' }));
    throw err;
  }
}
