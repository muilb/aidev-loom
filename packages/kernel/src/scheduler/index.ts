// kernel/scheduler — slot `maxParallel`, lease, chia lượt theo cây session (02 §14.1; INV-02, INV-05).
// Chỉ session `running` giữ slot; `waiting` / `paused` / `queued` không giữ. Lease = dòng `leases` (PK session_id):
// INSERT thành công mới được chạy (INV-02); rời `running` → xoá lease cùng transaction (session/transition.ts).
import { SCHEDULER_LIMITS, type DomainEventView, type QueueReason, type SlotsTopicEvent } from '@aidev/contracts';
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
}

const QUEUED_SQL = `SELECT id, COALESCE(parent_id, id) AS root FROM sessions WHERE state = 'queued' ORDER BY seq LIMIT 500`;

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
 * Chọn session kế (02 §14.1). `rows` theo `seq` tăng dần. Trong một cây: FIFO theo `seq`; giữa các cây: cây lâu chưa
 * được phục vụ nhất (`served` = số đếm lần phục vụ gần nhất), hoà thì cây có session cũ hơn.
 */
export function pickNext(rows: readonly QueuedRow[], served: ReadonlyMap<string, number>): QueuedRow | undefined {
  const firstOfRoot = new Map<string, QueuedRow>();
  for (const r of rows) if (!firstOfRoot.has(r.root)) firstOfRoot.set(r.root, r);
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

  const pick = () => pickNext(db.prepare(QUEUED_SQL).all<QueuedRow>(), served);

  function grant(row: QueuedRow): boolean {
    const ok = services.events.transact((emit) => {
      const cur = readSessionRow(db, row.id);
      if (!cur || cur.state !== 'queued') return false;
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
