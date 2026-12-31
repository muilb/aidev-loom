// Bộ máy chạy session của một engine: scheduler + runner + đẩy trạng thái session (02 §11 topic `sessions`,
// `session:<id>`). Tạo một lần theo `KernelServices` khi runtime đã gắn; module session / runner / recover dùng chung.
import type { DomainEventView, QueueReason, SessionDetail } from '@aidev/contracts';
import { createScheduler, type Scheduler } from '../scheduler/index.ts';
import { pendingApprovalOf, watchApprovals } from '../human/index.ts';
import type { KernelRouter, KernelServices } from '../services.ts';
import { type Publish, publishSession, readSessionRow, readSnapshotBrief, requireSessionRow, type SessionRow, toDetail, visibleQueueReason } from '../session/repo.ts';
import { type KernelRuntime, runtimeOf } from '../session/runtime.ts';
import { switchedAgent } from './agent-fallback.ts';
import { sessionRefs } from './attachments.ts';
import { createRunner, type Runner } from './runner.ts';
import { chatState, latestStepRun } from './step-runs.ts';
import { providerLimit, rateLimitedUntil, turnQueueOf, turnWaitReason } from './turn-queue.ts';

export interface SessionEngine {
  readonly rt: KernelRuntime;
  readonly scheduler: Scheduler;
  readonly runner: Runner;
  /** `SessionDetail` hiện tại (agent của chat, lý do chờ). Không có → `not_found`. */
  detail(sessionId: string): SessionDetail;
  /** `queueReason` của `detail`, không đọc phần còn lại (cây hỏi nhiều session một lần). Không có session → null. */
  queueReason(sessionId: string): QueueReason | null;
  /** Đẩy trạng thái hiện tại của session lên `sessions` + `session:<id>`. */
  refresh(sessionId: string): SessionDetail | null;
  /** Bắt đầu nhận việc: nghe bus, tick lần đầu (sau recover). Gọi một lần. */
  begin(): void;
}

/**
 * Event làm đổi dữ liệu hiển thị của session → đẩy lại `SessionDetail` (branch từ `workspace_created`, PR từ `step_finished`,
 * `pendingApprovalId` từ `approval_decided`).
 */
const REFRESH_ON = new Set([
  'session_state', 'agent_turn', 'chat_agent_changed', 'budget_changed', 'agent_rate_limited', 'workspace_created', 'step_finished',
  'approval_decided', 'agent_fallback',
]);

const engines = new WeakMap<KernelServices, SessionEngine>();

/** Agent hiện tại khi khác snapshot: chat đã đổi, hoặc vai trò của bước agent đầu tiên đã chuyển dự phòng (F06 R5b). */
function currentAgent(services: KernelServices, row: SessionRow) {
  const chosen = row.currentStepId ? chatState(latestStepRun(services.db, row.id, row.currentStepId)).agent : null;
  if (chosen) return chosen;
  const role = readSnapshotBrief(services.db, row.snapshot).firstRole;
  return (role ? switchedAgent(services.db, row.id, role) : null) ?? undefined;
}

function createEngine(services: KernelServices, rt: KernelRuntime, publish: Publish): SessionEngine {
  const onError = rt.onError ?? (() => {});
  const runner = createRunner({ services, rt, publish, onError });
  // Tick hoãn (lần đầu + sau event) bị bỏ khi engine đã đóng: DB có thể đã đóng ngay sau `onClose`.
  let closed = false;
  const defer = (fn: () => void) => void setImmediate(() => closed || fn());
  // Hàng lượt đổi → đẩy lại `slots` và session vừa vào / rời hàng / được cấp / nhả lượt (lý do "Chờ lượt", 02 §11).
  const turns = turnQueueOf(rt, (_provider, sessionId) =>
    defer(() => {
      publish('slots', [scheduler.slots()]);
      push(sessionId);
    }),
  );
  const scheduler: Scheduler = createScheduler({
    services, publish, executorId: rt.executorId, maxParallel: () => rt.settings.maxParallel(), start: (id) => runner.start(id), defer,
    providers: () => rt.providers.manifests().slice(0, 50).map((m) => ({
      provider: m.id, ...turns.stats(m.id), max: providerLimit(rt, m.id), rateLimitedUntil: rateLimitedUntil(services, m.id),
    })),
    maxPerProject: () => rt.settings.maxPerProject?.(),
  });
  // Lý do chờ: `queued` → scheduler; `running` đang chờ lượt agent → hàng provider / 429 (Owner chọn 2026-12-18), không thì
  // khoá `exclusive` của check (02 §6.1, T-08-17).
  const waitReason = (row: SessionRow): QueueReason | null =>
    row.state === 'running' ? (turnWaitReason(services, rt, row.id) ?? rt.stepWaits?.reason(row.id) ?? null) : scheduler.queueReason(row.id);
  // `pausePending` chỉ biết được ở engine chạy session; `pendingApprovalId` cần `ReviewPort` (vắng → field vắng).
  const extras = (row: SessionRow) => {
    const agent = currentAgent(services, row);
    const review = rt.review;
    return {
      queueReason: waitReason(row), ...(agent ? { agent } : {}), pausePending: runner.pausePending(row.id), manifest: (p: string) => rt.providers.get(p)?.manifest,
      ...(review ? { pendingApprovalId: pendingApprovalOf(services.db, review, row) } : {}),
      ...sessionRefs(rt, row.id),
      ...(rt.memoryUsage ? { memory: rt.memoryUsage(row.id) } : {}),
    };
  };
  /** `refresh` trong callback của bus / hàng chờ: lỗi chỉ ghi log. */
  const push = (id: string): void => {
    try {
      engine.refresh(id);
    } catch (err) {
      onError(err);
    }
  };
  const engine: SessionEngine = {
    rt, scheduler, runner,
    detail(id) {
      const row = requireSessionRow(services.db, id);
      return toDetail(row, readSnapshotBrief(services.db, row.snapshot), extras(row));
    },
    queueReason(id) {
      const row = readSessionRow(services.db, id);
      return row ? visibleQueueReason(row.state, waitReason(row)) : null;
    },
    refresh(id) {
      const row = readSessionRow(services.db, id);
      if (!row) return null;
      return publishSession(publish, row, readSnapshotBrief(services.db, row.snapshot), extras(row));
    },
    begin() {
      const off = scheduler.attach();
      const offRefresh = services.bus.subscribe((events: readonly DomainEventView[]) => {
        const ids = new Set(events.filter((e) => e.sessionId !== null && REFRESH_ON.has(e.type)).map((e) => e.sessionId as string));
        for (const id of ids) push(id);
      });
      const offWaits = rt.stepWaits?.watch((id) => defer(() => push(id)));
      // Topic `approvals` (F09, T-09-02): số approval đang chờ, đẩy sau commit khi đổi.
      const offApprovals = rt.review ? watchApprovals(services, rt.review, publish, onError) : () => {};
      rt.onClose(() => {
        closed = true;
        off();
        offRefresh();
        offWaits?.();
        offApprovals();
        runner.abortAll('shutdown');
      });
      defer(() => scheduler.tick());
    },
  };
  return engine;
}

/** Bộ máy của engine này; tạo lần đầu từ router. Chưa gắn runtime → `undefined`. */
export function sessionEngine(router: KernelRouter): SessionEngine | undefined {
  const existing = engines.get(router.services);
  if (existing) return existing;
  const rt = runtimeOf(router.services);
  if (!rt) return undefined;
  const engine = createEngine(router.services, rt, router.publish.bind(router));
  engines.set(router.services, engine);
  return engine;
}
