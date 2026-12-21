// `session.cancelTurn` (F04 R5): dừng lượt chat đang chạy, session về `waiting(input)` khi lượt kết thúc (≤ 5 s nhờ
// hạn chờ provider của gateway). `session.cancel` (02 §2.2, NFR-05): queued | running | waiting | paused → `cancelled`
// ngay trong transaction; lượt đang chạy bị huỷ (provider dừng + kill cây tiến trình trong hạn), step run đang mở →
// `cancelled`. Bước không phải agent đang chạy (F03 R8, T-03-07): `StepContext.signal` bị abort, step run chỉ `cancelled`
// khi bước đã dừng (cây tiến trình đã bị kill) hoặc quá `CANCEL_DEADLINE_MS`.
import { ApiFailure, apiError, isAgentStep } from '@aidev/contracts';
import type { KernelServices } from '../services.ts';
import { requireSessionRow } from '../session/repo.ts';
import { transitionIn } from '../session/transition.ts';
import type { SessionEngine } from './engine.ts';
import { runReviewWrite } from './findings.ts';
import { readSnapshot } from './snapshot.ts';
import { closeCancelledRuns, finishStepRun, latestStepRun } from './step-runs.ts';

function conflict(message: string, reason: string): never {
  throw new ApiFailure(apiError('conflict', message, { reason }));
}

export function cancelTurn(engine: SessionEngine, services: KernelServices, sessionId: string) {
  const row = requireSessionRow(services.db, sessionId);
  if (row.state !== 'running') conflict(`session ${row.id} không có lượt đang chạy (đang ${row.state})`, 'state');
  const step = readSnapshot(services.db, row.snapshot).workflow.steps.find((s) => s.id === row.currentStepId);
  if (step?.loop !== 'input') conflict('Dừng lượt chỉ dùng cho bước hội thoại; dùng session.cancel', 'not_input_step');
  if (!engine.runner.abort(row.id, 'cancel_turn')) conflict(`session ${row.id} không có lượt đang chạy`, 'state');
  return { session: engine.detail(row.id) };
}

const CANCELLABLE = ['queued', 'running', 'waiting', 'paused'] as const;

export function cancelSession(engine: SessionEngine, services: KernelServices, sessionId: string) {
  services.events.transact((emit) => {
    const row = requireSessionRow(services.db, sessionId);
    const step = row.currentStepId ? readSnapshot(services.db, row.snapshot).workflow.steps.find((s) => s.id === row.currentStepId) : undefined;
    const sr = step ? latestStepRun(services.db, row.id, step.id) : undefined;
    transitionIn(services, emit, row.id, 'cancelled', { actor: 'user', from: CANCELLABLE });
    // Đang chờ người: approval đóng cùng commit, không có lúc nào session đã huỷ mà thẻ còn trong "Cần bạn" (F09 R9, INV-03).
    const review = engine.rt.review;
    if (review?.closeEnded) runReviewWrite(services.db, emit, review.closeEnded(row.id));
    if (step && !isAgentStep(step) && row.state === 'running') return; // runner đóng step run khi bước dừng
    if (sr && (sr.state === 'running' || sr.state === 'pending')) finishStepRun(services, emit, sr, 'cancelled');
  });
  if (!engine.runner.abort(sessionId, 'cancel')) closeCancelledRuns(services, sessionId); // không có bước nào đang chạy
  return { session: engine.detail(sessionId) };
}
