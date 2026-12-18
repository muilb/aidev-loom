// kernel/scheduler — slot `maxParallel` / `maxPerProject`, lease, chia lượt theo cây session (02 §14.1; INV-02, INV-05).
// Chỉ session `running` giữ slot; `waiting` (approval / input) / `paused` / `queued` không giữ. Lease = dòng `leases`
// (PK session_id): INSERT thành công mới được chạy (INV-02); rời `running` → xoá lease cùng transaction
// (session/transition.ts). Hết chờ → `queued` → event `session_state` → `tick` (attach): chỉ scheduler đưa về `running`.
import {
  SCHEDULER_LIMITS, isAgentStep, type DomainEventView, type QueueReason, type SlotsTopicEvent, type WorkflowStep,
} from '@aidev/contracts';
import type { KernelRouter, KernelServices } from '../services.ts';
import { type Publish, publishSession, readSessionRow, readSnapshotBrief } from '../session/repo.ts';
import { transitionIn } from '../session/transition.ts';

export interface SchedulerDeps {
  services: KernelServices;
  publish: Publish;
  /** Executor của engine này (ghi vào `leases.executor_id`). */
  executorId: string;
  /** `limits.maxParallel` của Settings (F12 R8); đọc mỗi lần chọn để đổi cài đặt có hiệu lực ngay. */
  maxParallel(): number;
  /** Lượt agent theo provider cho topic `slots` (02 §5, F16 R7); vắng = rỗng. */
  providers?(): SlotsTopicEvent['providers'];
  /** `limits.maxPerProject` (F12 R8): số session có worktree `running` cùng lúc trong một project; vắng = mặc định 2. */
  maxPerProject?(): number | undefined;
  /** Session vừa được cấp slot (`running`): runner bắt đầu chạy. Không chờ. */
  start(sessionId: string): void;
  /** Lên lịch `tick` (mặc định `setImmediate`); test truyền hàm chạy đồng bộ. */
  defer?(fn: () => void): void;
}

export interface Scheduler {
  /** Cấp slot cho session `queued` tới khi hết slot. Trả id các session vừa chạy. */
  tick(): string[];
  /** Lý do chờ của một session `queued` (F01 R6, F03 R1b). */
  queueReason(sessionId: string): QueueReason | null;
  slots(): SlotsTopicEvent;
  /** Nghe event đã commit: session mới / về `queued` / rời `running` → `tick` (đã gộp). */
  attach(): () => void;
}

export interface QueuedRow {
  id: string;
  root: string;
  /** Project của session có worktree; `null` = không chiếm slot project. */
  project?: string | null;
}

interface SlotRow {
  id: string;
  root: string;
  projectId: string | null;
  snapshot: string;
}

const COLS = 'id, COALESCE(parent_id, id) AS root, project_id AS projectId, workflow_snapshot AS snapshot';
const QUEUED_SQL = `SELECT ${COLS} FROM sessions WHERE state = 'queued' ORDER BY seq LIMIT 500`;
const RUNNING_SQL = `SELECT ${COLS} FROM sessions WHERE state = 'running' AND project_id IS NOT NULL`;

/** `workspace` thực tế của workflow (02 §3.2: mặc định `worktree` nếu có bước ghi file, §3.8 luật 5). */
export function usesWorktree(w: { workspace?: 'worktree' | 'none'; steps: readonly WorkflowStep[] }): boolean {
  return (w.workspace ?? (w.steps.some((s) => isAgentStep(s) && s.with.profile === 'workspace-write') ? 'worktree' : 'none')) === 'worktree';
}

function clampSlots(n: number): number {
  return Math.min(SCHEDULER_LIMITS.max, Math.max(SCHEDULER_LIMITS.min, Math.floor(n)));
}

/** Event làm thay đổi cung / cầu slot. */
function affectsSlots(e: DomainEventView): boolean {
  if (e.type === 'session_created') return true;
  if (e.type !== 'session_state') return false;
  const p = e.payload as { from?: string; to?: string };
  return p.to === 'queued' || p.from === 'running';
}

/**
 * Chọn session kế (02 §14.1). `rows` theo `seq` tăng dần. Chỉ xét session đủ điều kiện (`eligible`: project còn slot).
 * Trong một cây: FIFO theo `seq`; giữa các cây: cây lâu chưa được phục vụ nhất (`served` = số đếm lần phục vụ gần nhất),
 * hoà thì cây có session cũ hơn.
 */
export function pickNext(
  rows: readonly QueuedRow[],
  served: ReadonlyMap<string, number>,
  eligible: (r: QueuedRow) => boolean = () => true,
): QueuedRow | undefined {
  const firstOfRoot = new Map<string, QueuedRow>();
  for (const r of rows) if (!firstOfRoot.has(r.root) && eligible(r)) firstOfRoot.set(r.root, r);
  let best: QueuedRow | undefined;
  let bestServed = Infinity;
  for (const [root, r] of firstOfRoot) {
    const s = served.get(root) ?? -1;
    if (s < bestServed) {
      best = r;
      bestServed = s;
    }
  }
  return best;
}

/** Slot project (02 §14.1): project của session có worktree; số session có worktree `running` theo project. */
function worktreeSlots(db: KernelServices['db']): {
  project(r: Pick<SlotRow, 'projectId' | 'snapshot'>): string | null;
  running(): Map<string, number>;
  count(project: string): number;
} {
  /** Snapshot bất biến theo hash → cache cờ worktree. */
  const worktreeOf = new Map<string, boolean>();
  function project(r: Pick<SlotRow, 'projectId' | 'snapshot'>): string | null {
    if (r.projectId === null) return null;
    let wt = worktreeOf.get(r.snapshot);
    if (wt === undefined) {
      const snap = db.prepare('SELECT workflow_json AS j FROM workflow_snapshots WHERE hash = ?').get<{ j: string }>(r.snapshot);
      wt = snap ? usesWorktree((JSON.parse(snap.j) as { workflow: Parameters<typeof usesWorktree>[0] }).workflow) : false;
      worktreeOf.set(r.snapshot, wt);
    }
    return wt ? r.projectId : null;
  }
  function running(): Map<string, number> {
    const m = new Map<string, number>();
    for (const r of db.prepare(RUNNING_SQL).all<SlotRow>()) {
      const p = project(r);
      if (p !== null) m.set(p, (m.get(p) ?? 0) + 1);
    }
    return m;
  }
  return { project, running, count: (p) => running().get(p) ?? 0 };
}

export function createScheduler(deps: SchedulerDeps): Scheduler {
  const { services } = deps;
  const db = services.db;
  /** Lần phục vụ gần nhất của mỗi cây (số đếm tăng dần): chọn cây lâu chưa được phục vụ nhất (02 §14.1). */
  const served = new Map<string, number>();
  let counter = 0;
  let pending = false;
  const defer = deps.defer ?? ((fn: () => void) => void setImmediate(fn));
  const running = () => db.prepare(`SELECT COUNT(*) AS n FROM sessions WHERE state = 'running'`).get<{ n: number }>()?.n ?? 0;
  const queuedCount = () => db.prepare(`SELECT COUNT(*) AS n FROM sessions WHERE state = 'queued'`).get<{ n: number }>()?.n ?? 0;
  const max = () => clampSlots(deps.maxParallel());
  const maxProject = () => clampSlots(deps.maxPerProject?.() ?? SCHEDULER_LIMITS.defaultMaxPerProject);
  const wt = worktreeSlots(db);

  function pick(): QueuedRow | undefined {
    const rows = db.prepare(QUEUED_SQL).all<SlotRow>().map((r) => ({ id: r.id, root: r.root, project: wt.project(r) }));
    const busy = wt.running();
    const cap = maxProject();
    return pickNext(rows, served, (r) => r.project == null || (busy.get(r.project) ?? 0) < cap);
  }

  function grant(row: QueuedRow): boolean {
    const ok = services.events.transact((emit) => {
      const cur = readSessionRow(db, row.id);
      if (!cur || cur.state !== 'queued') return false;
      // Kiểm lại slot project trong transaction: executor khác có thể vừa cấp (INV-05).
      if (row.project != null && wt.count(row.project) >= maxProject()) return false;
      const lease = db.prepare('INSERT OR IGNORE INTO leases (session_id, executor_id, acquired_at) VALUES (?, ?, ?)');
      if (lease.run(row.id, deps.executorId, services.now()).changes !== 1) return false; // INV-02: đã có executor
      transitionIn(services, emit, row.id, 'running', { from: ['queued'] });
      return true;
    });
    if (!ok) return false;
    served.set(row.root, counter++);
    const after = readSessionRow(db, row.id);
    if (after) publishSession(deps.publish, after, readSnapshotBrief(db, after.snapshot));
    return true;
  }

  function slots(): SlotsTopicEvent {
    return { type: 'slots', running: running(), maxParallel: max(), queued: queuedCount(), providers: deps.providers?.() ?? [] };
  }

  function tick(): string[] {
    const started: string[] = [];
    const skip = new Set<string>();
    while (running() < max()) {
      const row = pick();
      if (!row || skip.has(row.id)) break;
      if (grant(row)) started.push(row.id);
      else skip.add(row.id);
    }
    deps.publish('slots', [slots()]);
    for (const id of started) deps.start(id);
    return started;
  }

  return {
    tick,
    slots,
    queueReason(sessionId) {
      const row = readSessionRow(db, sessionId);
      if (row?.state !== 'queued') return null;
      const p = wt.project(row);
      const n = p === null ? 0 : wt.count(p);
      if (p !== null && n >= maxProject()) return { kind: 'project_slots', running: n, max: maxProject() };
      return { kind: 'slots', running: running(), max: max() };
    },
    attach() {
      return services.bus.subscribe((events) => {
        if (pending || !events.some(affectsSlots)) return;
        pending = true;
        defer(() => {
          pending = false;
          tick();
        });
      });
    },
  };
}

/** Topic `slots` không có command / query riêng (02 §11): scheduler đẩy sau mỗi lần cấp / nhả slot. */
export function registerSchedulerHandlers(_router: KernelRouter): void {}
