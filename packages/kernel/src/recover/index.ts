// kernel/recover — khôi phục sau crash / tắt máy (NFR-06, 02 §14.1): lúc engine khởi động, session còn `running`
// (lượt của executor cũ đã chết) → `failed: interrupted`, `resumable`; xoá mọi lease cũ. Bước thường đang chạy →
// step run `failed: interrupted` (resume mở lần chạy mới); bước hội thoại giữ step run mở (chat tiếp tục khi resume).
// Chỉ còn bước phụ (`on_fail: ignore`) mà mọi bước chính đã xong → session vẫn xong, runner kết thúc nó (`cut-short.ts`, T-15-45).
// Lượt agent đang chạy lúc engine chết được ghi vào `agent_turns` từ transcript (T-06-60), cùng transaction.
import type { Db } from '@aidev/contracts';
import type { KernelRouter, KernelServices } from '../services.ts';
import { runtimeOf } from '../session/runtime.ts';
import { transitionIn } from '../session/transition.ts';
import { runReviewWrite } from '../runner/findings.ts';
import { onlyExtrasLeft } from '../runner/cut-short.ts';
import { sessionEngine } from '../runner/engine.ts';
import { readSnapshot } from '../runner/snapshot.ts';
import { lostTurnFiles, readLostTurn } from '../runner/lost-turn.ts';
import { closeCancelledRuns, finishStepRun, latestStepRun, openCancelledRuns, type StepRunRow } from '../runner/step-runs.ts';
import { recordTurn, type TurnRecord } from '../runner/turn-record.ts';

export interface RecoverResult {
  /** Session `running` đã chuyển `failed: interrupted`. */
  interrupted: string[];
  /** Số lease cũ đã xoá. */
  leasesCleared: number;
}

interface OpenRun {
  sr: StepRunRow;
  /** Bước hội thoại: step run mở suốt cuộc chat. */
  loop: boolean;
}

function openRun(db: Db, id: string, snapshot: string, stepId: string | null): OpenRun | null {
  const step = stepId ? readSnapshot(db, snapshot).workflow.steps.find((s) => s.id === stepId) : undefined;
  const sr = step ? latestStepRun(db, id, step.id) : undefined;
  return step && sr?.state === 'running' ? { sr, loop: step.loop === 'input' } : null;
}

/** Mọi lượt bị ngắt của step run. Không đọc được transcript nào → báo lỗi, bỏ qua riêng lượt đó: engine vẫn phải khởi động được. */
function lostTurns(services: KernelServices, sr: StepRunRow): TurnRecord[] {
  const rt = runtimeOf(services);
  if (!rt) return [];
  const orReport = <T>(read: () => T, otherwise: T): T => {
    try {
      return read();
    } catch (err) {
      rt.onError?.(err);
      return otherwise;
    }
  };
  return orReport(() => lostTurnFiles(services.db, rt.home, sr), []).flatMap((f) => orReport(() => readLostTurn(services.db, rt.home, sr, f), null) ?? []);
}

/** Session đã huỷ mà engine tắt trước khi bước dừng (T-03-07): ghi lượt bị ngắt rồi đóng step run. */
function recoverCancelled(services: KernelServices): void {
  const lost = openCancelledRuns(services.db).flatMap((sr) => lostTurns(services, sr));
  if (lost.length > 0) services.events.transact((emit) => lost.forEach((t) => recordTurn(services, emit, t)));
  closeCancelledRuns(services);
}

/**
 * Chạy một lần lúc khởi động, TRƯỚC khi scheduler cấp slot. `executorId` = executor mới (lease của nó được giữ). `finish`: session chỉ còn bước phụ được giữ
 * `running`, lease chuyển sang executor này, rồi giao cho nó kết thúc; vắng → session đó cũng thành `failed: interrupted`.
 */
export function recover(services: KernelServices, executorId: string, finish?: (sessionId: string) => void): RecoverResult {
  const db = services.db;
  const rows = db
    .prepare(`SELECT id, workflow_snapshot AS snapshot, current_step_id AS stepId FROM sessions WHERE state = 'running' ORDER BY seq LIMIT 500`)
    .all<{ id: string; snapshot: string; stepId: string | null }>();
  const stale = db.prepare('SELECT COUNT(*) AS n FROM leases WHERE executor_id <> ?').get<{ n: number }>(executorId)?.n ?? 0;
  const interrupted: string[] = [];
  for (const r of rows) {
    const lease = db.prepare('SELECT executor_id AS e FROM leases WHERE session_id = ?').get<{ e: string }>(r.id);
    if (lease?.e === executorId) continue;
    const open = openRun(db, r.id, r.snapshot, r.stepId);
    const lost = open ? lostTurns(services, open.sr) : [];
    const done = finish !== undefined && onlyExtrasLeft(readSnapshot(db, r.snapshot).workflow.steps, r.stepId);
    services.events.transact((emit) => {
      for (const t of lost) recordTurn(services, emit, t);
      if (done) {
        db.prepare('INSERT OR REPLACE INTO leases (session_id, executor_id, acquired_at) VALUES (?, ?, ?)').run(r.id, executorId, services.now());
        return;
      }
      if (open && !open.loop) finishStepRun(services, emit, open.sr, 'failed', { reason: 'interrupted' });
      transitionIn(services, emit, r.id, 'failed', { reason: 'interrupted', resumable: true, from: ['running'], detail: { cause: 'recover' } });
    });
    if (done) finish(r.id);
    else interrupted.push(r.id);
  }
  recoverCancelled(services);
  db.prepare('DELETE FROM leases WHERE executor_id <> ?').run(executorId);
  return { interrupted, leasesCleared: stale };
}

/** Đăng ký (README §5): chạy `recover` ngay khi engine đăng ký handler — trước tick đầu của scheduler (setImmediate). */
export function registerRecoverHandlers(router: KernelRouter): void {
  const rt = runtimeOf(router.services);
  if (!rt) return;
  const runner = sessionEngine(router)?.runner;
  recover(router.services, rt.executorId, runner && ((id) => runner.finish(id)));
  // DB của bản cũ: huỷ session không đóng approval → thẻ treo của session đã kết thúc (F09 R9). Không có gì treo → không đổi gì.
  const close = rt.review?.closeEnded?.(null);
  if (close) router.services.events.transact((emit) => runReviewWrite(router.services.db, emit, close));
}
