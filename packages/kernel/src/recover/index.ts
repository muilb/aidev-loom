// kernel/recover — khôi phục sau crash / tắt máy (NFR-06, 02 §14.1): lúc engine khởi động, session còn `running`
// (lượt của executor cũ đã chết) → `failed: interrupted`, `resumable`; xoá mọi lease cũ. Bước thường đang chạy →
// step run `failed: interrupted` (resume mở lần chạy mới); bước hội thoại giữ step run mở (chat tiếp tục khi resume).
import type { Emit } from '../events/index.ts';
import type { KernelRouter, KernelServices } from '../services.ts';
import { runtimeOf } from '../session/runtime.ts';
import { transitionIn } from '../session/transition.ts';
import { runReviewWrite } from '../runner/findings.ts';
import { readSnapshot } from '../runner/snapshot.ts';
import { closeCancelledRuns, finishStepRun, latestStepRun } from '../runner/step-runs.ts';

export interface RecoverResult {
  /** Session `running` đã chuyển `failed: interrupted`. */
  interrupted: string[];
  /** Số lease cũ đã xoá. */
  leasesCleared: number;
}

function interruptStep(services: KernelServices, emit: Emit, id: string, snapshot: string, stepId: string | null): void {
  if (!stepId) return;
  const step = readSnapshot(services.db, snapshot).workflow.steps.find((s) => s.id === stepId);
  const sr = step ? latestStepRun(services.db, id, step.id) : undefined;
  if (step?.loop === 'input' || sr?.state !== 'running') return;
  finishStepRun(services, emit, sr, 'failed', { reason: 'interrupted' });
}

/** Chạy một lần lúc khởi động, TRƯỚC khi scheduler cấp slot. `executorId` = executor mới (lease của nó được giữ). */
export function recover(services: KernelServices, executorId: string): RecoverResult {
  const db = services.db;
  const rows = db
    .prepare(`SELECT id, workflow_snapshot AS snapshot, current_step_id AS stepId FROM sessions WHERE state = 'running' ORDER BY seq LIMIT 500`)
    .all<{ id: string; snapshot: string; stepId: string | null }>();
  const stale = db.prepare('SELECT COUNT(*) AS n FROM leases WHERE executor_id <> ?').get<{ n: number }>(executorId)?.n ?? 0;
  const interrupted: string[] = [];
  for (const r of rows) {
    const lease = db.prepare('SELECT executor_id AS e FROM leases WHERE session_id = ?').get<{ e: string }>(r.id);
    if (lease?.e === executorId) continue;
    services.events.transact((emit) => {
      interruptStep(services, emit, r.id, r.snapshot, r.stepId);
      transitionIn(services, emit, r.id, 'failed', { reason: 'interrupted', resumable: true, from: ['running'], detail: { cause: 'recover' } });
    });
    interrupted.push(r.id);
  }
  closeCancelledRuns(services); // huỷ xong nhưng engine tắt trước khi bước dừng (T-03-07)
  db.prepare('DELETE FROM leases WHERE executor_id <> ?').run(executorId);
  return { interrupted, leasesCleared: stale };
}

/** Đăng ký (README §5): chạy `recover` ngay khi engine đăng ký handler — trước tick đầu của scheduler (setImmediate). */
export function registerRecoverHandlers(router: KernelRouter): void {
  const rt = runtimeOf(router.services);
  if (!rt) return;
  recover(router.services, rt.executorId);
  // DB của bản cũ: huỷ session không đóng approval → thẻ treo của session đã kết thúc (F09 R9). Không có gì treo → không đổi gì.
  const close = rt.review?.closeEnded?.(null);
  if (close) router.services.events.transact((emit) => runReviewWrite(router.services.db, emit, close));
}
