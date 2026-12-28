// T-06-17: scheduler `maxPerProject` cho session có worktree (02 §14.1); `waiting(approval)` / `waiting(input)` không giữ
// slot, hết chờ → `queued` → chỉ scheduler đưa về `running`; chạy song song 20 lần không cấp trùng (INV-02, INV-05).
import { WorkflowSchema, type SessionDetail, type Workflow } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { createScheduler, pickNext, usesWorktree, type Scheduler } from '../src/scheduler/index.ts';
import { attachRuntime, registerSessionHandlers, transition } from '../src/session/index.ts';
import { harness, type Harness } from './helpers/phase1-db.ts';
import { CHAT_WORKFLOW, PROJECT_ID, stubRuntime } from './helpers/runtime-stub.ts';

const P2 = '01JF0000000000000000000P02';

const wf = (id: string, extra: Record<string, unknown>, profile: string, role: string): Workflow =>
  WorkflowSchema.parse({
    schema: 'aidev/workflow@1', id, title: id, input: { request: 'optional' }, ...extra,
    steps: [{ id: 'a', uses: 'agent', with: { role, profile, prompt: 'x' } }],
  });
/** `workspace: worktree` khai rõ. */
const WT = wf('wt', { workspace: 'worktree' }, 'read-only', 'planner');
/** Không khai `workspace`, có bước ghi file → mặc định worktree (02 §3.2). */
const WT_IMPLICIT = wf('wt-implicit', {}, 'workspace-write', 'implementer');
/** Có project nhưng `workspace: none` → không chiếm slot project. */
const NO_WT = wf('no-wt', { workspace: 'none' }, 'read-only', 'planner');

let h: Harness;
const detachers: (() => void)[] = [];
afterEach(() => {
  for (const d of detachers.splice(0)) d();
  h?.db.close();
});

function boot(): void {
  h = harness();
  for (const [id, name] of [[PROJECT_ID, 'web-shop'], [P2, 'api']] as const) {
    h.db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, 0)').run(id, name, `C:/repo/${name}`);
  }
  attachRuntime(h.services, stubRuntime({
    workflows: [CHAT_WORKFLOW, WT, WT_IMPLICIT, NO_WT],
    projects: [{ id: PROJECT_ID, name: 'web-shop', path: 'C:/repo/web-shop', readAllow: [] }, { id: P2, name: 'api', path: 'C:/repo/api', readAllow: [] }],
  }));
  registerSessionHandlers(h.router);
}

function scheduler(o: { maxParallel: number; maxPerProject?: number; executorId?: string; defer?: (fn: () => void) => void }): { sched: Scheduler; started: string[] } {
  const started: string[] = [];
  const sched = createScheduler({
    services: h.services, publish: h.router.publish, executorId: o.executorId ?? 'exec-1',
    maxParallel: () => o.maxParallel, maxPerProject: () => o.maxPerProject, start: (id) => started.push(id),
    defer: o.defer ?? ((fn) => fn()),
  });
  return { sched, started };
}

async function create(workflowId: string, projectId?: string): Promise<string> {
  const { session } = await h.call<{ session: SessionDetail }>('session.create', {
    workflowId, request: 'x', ...(projectId ? { projectId } : {}),
  });
  return session.id;
}

const stateOf = (id: string) => h.db.prepare('SELECT state FROM sessions WHERE id = ?').get<{ state: string }>(id)?.state;
const leaseCount = () => h.db.prepare('SELECT COUNT(*) AS n FROM leases').get<{ n: number }>()?.n ?? 0;

describe('kernel/scheduler — maxPerProject (T-06-17)', () => {
  it('usesWorktree: khai rõ, mặc định khi có bước workspace-write, none', () => {
    expect([usesWorktree(WT), usesWorktree(WT_IMPLICIT), usesWorktree(NO_WT), usesWorktree(CHAT_WORKFLOW)]).toEqual([true, true, false, false]);
  });

  it('pickNext: cây chỉ có session không đủ điều kiện bị bỏ qua; trong cây lấy session đủ điều kiện đầu tiên theo seq', () => {
    const rows = [{ id: 'a', root: 'r1', project: 'p' }, { id: 'b', root: 'r1', project: null }, { id: 'c', root: 'r2', project: 'p' }];
    expect(pickNext(rows, new Map(), (r) => r.project !== 'p')?.id).toBe('b');
    expect(pickNext(rows.filter((r) => r.id !== 'b'), new Map(), (r) => r.project !== 'p')).toBeUndefined();
  });

  it('INV-05: project hết slot worktree → session chờ lý do project_slots; session không worktree và project khác vẫn chạy', async () => {
    boot();
    const { sched } = scheduler({ maxParallel: 8, maxPerProject: 1 });
    const a = await create('wt', PROJECT_ID);
    const b = await create('wt-implicit', PROJECT_ID);
    const c = await create('no-wt', PROJECT_ID);
    const d = await create('chat', PROJECT_ID);
    const e = await create('wt', P2);
    expect(sched.tick()).toEqual([a, c, d, e]);
    expect(stateOf(b)).toBe('queued');
    expect(sched.queueReason(b)).toEqual({ kind: 'project_slots', running: 1, max: 1 });
    transition(h.services, a, 'succeeded');
    expect(sched.tick()).toEqual([b]);
  });

  it('maxPerProject vắng → mặc định 2; slot chung hết trước → lý do slots', async () => {
    boot();
    const { sched } = scheduler({ maxParallel: 4 });
    const [a, b, c, d] = [await create('wt', PROJECT_ID), await create('wt', PROJECT_ID), await create('wt', PROJECT_ID), await create('chat')];
    expect(sched.tick()).toEqual([a, b, d]);
    expect(sched.queueReason(c)).toEqual({ kind: 'project_slots', running: 2, max: 2 });
    const { sched: small } = scheduler({ maxParallel: 3 });
    expect(small.queueReason(c)).toEqual({ kind: 'project_slots', running: 2, max: 2 });
    const e = await create('wt', P2);
    expect(small.queueReason(e)).toEqual({ kind: 'slots', running: 3, max: 3 });
  });

  for (const waitingFor of ['approval', 'input'] as const) {
    it(`INV-05: waiting(${waitingFor}) không giữ slot chung lẫn slot project; hết chờ → queued → chỉ scheduler cấp lại`, async () => {
      boot();
      const deferred: (() => void)[] = [];
      const flush = () => deferred.splice(0).forEach((fn) => fn());
      const { sched, started } = scheduler({ maxParallel: 8, maxPerProject: 1, defer: (fn) => deferred.push(fn) });
      detachers.push(sched.attach());
      const a = await create('wt', PROJECT_ID);
      const b = await create('wt', PROJECT_ID);
      flush();
      expect(started).toEqual([a]);
      transition(h.services, a, 'waiting', { waitingFor });
      flush();
      expect([stateOf(a), stateOf(b), leaseCount()]).toEqual(['waiting', 'running', 1]);
      transition(h.services, a, 'queued', { from: ['waiting'] });
      flush();
      expect(stateOf(a)).toBe('queued');
      expect(sched.queueReason(a)).toEqual({ kind: 'project_slots', running: 1, max: 1 });
      transition(h.services, b, 'succeeded');
      flush();
      expect(stateOf(a)).toBe('running');
      expect(started).toEqual([a, b, a]);
    });
  }

  it('INV-02, INV-05: 20 lần, hai executor tick xen kẽ khi tạo / kết thúc session → không cấp trùng, không vượt giới hạn', async () => {
    for (let round = 0; round < 20; round++) {
      boot();
      const pending: (() => void)[] = [];
      const defer = (fn: () => void) => void pending.push(fn);
      const one = scheduler({ maxParallel: 3, maxPerProject: 2, executorId: 'exec-1', defer });
      const two = scheduler({ maxParallel: 3, maxPerProject: 2, executorId: 'exec-2', defer });
      detachers.push(one.sched.attach(), two.sched.attach());
      const kinds = ['wt', 'wt-implicit', 'chat', 'no-wt'];
      const ids = await Promise.all(Array.from({ length: 12 }, (_, i) =>
        create(kinds[(i + round) % kinds.length] ?? 'chat', i % 3 === 2 ? P2 : PROJECT_ID)));
      let guard = 0;
      while (ids.some((id) => stateOf(id) !== 'succeeded') && guard++ < 200) {
        // thứ tự chạy tick hoãn đổi theo vòng → hai scheduler xen kẽ
        const fns = pending.splice(0);
        if (round % 2) fns.reverse();
        for (const fn of fns) fn();
        const running = h.db.prepare(`SELECT s.id, s.project_id AS p, s.workflow_snapshot AS snap, l.executor_id AS ex
          FROM sessions s LEFT JOIN leases l ON l.session_id = s.id WHERE s.state = 'running'`).all<{ id: string; p: string | null; snap: string; ex: string | null }>();
        expect(running.length).toBeLessThanOrEqual(3);
        expect(running.every((r) => r.ex !== null)).toBe(true);
        expect(leaseCount()).toBe(running.length);
        const wtPerProject = new Map<string, number>();
        for (const r of running) {
          const j = h.db.prepare('SELECT workflow_json AS j FROM workflow_snapshots WHERE hash = ?').get<{ j: string }>(r.snap)?.j ?? '{}';
          const wfId = (JSON.parse(j) as { workflow?: { id: string } }).workflow?.id;
          if (r.p && (wfId === 'wt' || wfId === 'wt-implicit')) wtPerProject.set(r.p, (wtPerProject.get(r.p) ?? 0) + 1);
        }
        expect(Math.max(0, ...wtPerProject.values())).toBeLessThanOrEqual(2);
        const done = running[round % Math.max(1, running.length)];
        if (done) transition(h.services, done.id, 'succeeded');
        else if (!pending.length) one.sched.tick();
      }
      const all = [...one.started, ...two.started];
      expect(new Set(all).size).toBe(all.length); // mỗi session chỉ được cấp một lần
      expect(all.sort()).toEqual([...ids].sort());
      for (const d of detachers.splice(0)) d();
      h.db.close();
    }
    h = harness(); // afterEach đóng bản này
  });
});
