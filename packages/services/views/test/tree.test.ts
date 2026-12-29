import type { QueueReason, SessionDetail } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import { newUlid } from '@aidev/service-project';
import { matchesFilter, normalizeText, registerTreeViewHandlers, type SessionPort } from '../src/tree.ts';

let env: KernelEnv;
afterEach(() => {
  env?.close();
  env = undefined as never;
});

const P1 = '01JF00000000000000000000P1';
const P2 = '01JF00000000000000000000P2';
let seq = 0;

/**
 * Chạy `call` năm lần, trả kết quả và lần nhanh nhất (ms). Runner CI chạy nhiều file test cùng lúc nên một lần đo có thể gồm cả lúc
 * chờ CPU; mã chậm thật thì cả năm lần đều chậm.
 */
async function fastest<T>(call: () => Promise<T>): Promise<{ result: T; ms: number }> {
  let best: { result: T; ms: number } | undefined;
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    const result = await call();
    const ms = performance.now() - t0;
    if (!best || ms < best.ms) best = { result, ms };
  }
  return best as { result: T; ms: number };
}

interface Opts {
  project?: string | null;
  parent?: string | null;
  state?: string;
  waitingFor?: string | null;
  workflow?: 'chat' | 'fix' | 'pr';
  title?: string;
  request?: string;
  updatedAt?: number;
  pinned?: boolean;
  archived?: boolean;
}

function addSession(o: Opts = {}): string {
  const id = newUlid(1_700_000_000_000 + seq);
  seq++;
  env.db.prepare(`INSERT INTO sessions (id, seq, project_id, parent_id, workflow_snapshot, title, request, params_json, state, waiting_for,
    pinned, archived, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, '{}', ?, ?, ?, ?, 1, ?)`).run(
    id, seq, o.project ?? null, o.parent ?? null, o.workflow ?? 'fix', o.title ?? `phiên ${seq}`, o.request ?? null, o.state ?? 'succeeded',
    o.waitingFor ?? null, o.pinned ? 1 : 0, o.archived ? 1 : 0, o.updatedAt ?? seq,
  );
  return id;
}

/** `session.get` giả của luồng A: đọc lại dòng sessions, đủ trường của SessionDetail. */
function detailOf(id: string): SessionDetail | undefined {
  const r = env.db
    .prepare('SELECT seq, title, project_id AS projectId, state, pinned, archived FROM sessions WHERE id = ?')
    .get<{ seq: number; title: string; projectId: string | null; state: SessionDetail['state']; pinned: number; archived: number }>(id);
  if (!r) return undefined;
  return {
    id, seq: r.seq, title: r.title, projectId: r.projectId, parentId: null,
    workflow: { id: 'fix', title: 'Sửa lỗi', source: 'built-in', hash: 'a'.repeat(64) },
    request: null, params: {}, state: r.state, stateReason: null, waitingFor: null, queueReason: null, resumable: false,
    currentStepId: null, iteration: 1, budget: { tokens: 1, turns: 1, minutes: null },
    usage: { tokens: 0, turns: 0, minutes: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
    agent: null, isolationLevel: 'A', pinned: r.pinned === 1, archived: r.archived === 1, createdAt: 1, updatedAt: 1, endedAt: null,
  };
}

function setup(port?: SessionPort) {
  seq = 0;
  env = kernelEnv();
  const db = env.db;
  // DB test của lõi dựng bảng migration 001 + 002; `workspace_json` là cột của 003 (F10 §6) mà cây đọc `branch`.
  db.exec('ALTER TABLE sessions ADD COLUMN workspace_json TEXT; ALTER TABLE sessions ADD COLUMN pause_reason TEXT');
  db.prepare("INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('chat', ?, 1)").run(JSON.stringify({ isolationLevel: 'A', source: 'builtin', workflow: { id: 'chat', title: 'Chat' } }));
  db.prepare("INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('fix', ?, 1)").run(JSON.stringify({ isolationLevel: 'A', source: 'builtin', workflow: { id: 'fix', title: 'Sửa lỗi' } }));
  db.prepare("INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('pr', ?, 1)").run(JSON.stringify({
    isolationLevel: 'A', source: 'builtin', workflow: { id: 'pr', title: 'Tới PR', steps: [{ id: 'code', uses: 'agent' }, { id: 'pr', uses: 'git.pr' }] },
  }));
  db.prepare("INSERT INTO projects (id, name, path, created_at, settings_json) VALUES (?, 'web-shop', 'D:/w', 1, ?)")
    .run(P1, JSON.stringify({ identity: null }));
  db.prepare("INSERT INTO projects (id, name, path, created_at, settings_json) VALUES (?, 'api', 'D:/a', 2, ?)")
    .run(P2, JSON.stringify({ identity: { name: 'a', email: 'a@x' } }));
  registerTreeViewHandlers(env.router, port ? { sessions: port } : {});
}

describe('service-views/tree — session.tree (F01 R1, R4, R9)', () => {
  it('F01 §6: node có stateReason + resumable + pauseReason (T-16-26) cùng cách suy ra với SessionDetail (failInfo), cả gốc lẫn con', async () => {
    setup();
    const root = addSession({ project: P1, state: 'failed' });
    const child = addSession({ project: P1, parent: root, state: 'failed' });
    const paused = addSession({ project: P1, state: 'paused' });
    const done = addSession({ project: P1 });
    env.db.prepare("UPDATE sessions SET state_reason = 'interrupted', resumable = 1 WHERE id = ?").run(root);
    env.db.prepare("UPDATE sessions SET state_reason = 'budget_exceeded', resumable = 0 WHERE id = ?").run(child);
    env.db.prepare('UPDATE sessions SET resumable = 1, pause_reason = ? WHERE id = ?').run('app_quit', paused);
    const t = (await env.call('session.tree', {})) as { projects: { roots: { id: string; stateReason?: unknown; resumable?: unknown; children?: { id: string }[] }[] }[] };
    const roots = t.projects.flatMap((p) => p.roots);
    const node = (id: string) => roots.find((r) => r.id === id);
    expect(node(root)).toMatchObject({ stateReason: 'interrupted', resumable: true, children: [{ id: child, stateReason: 'budget_exceeded', resumable: false }] });
    expect(node(paused)).toMatchObject({ stateReason: null, resumable: true, pauseReason: 'app_quit' });
    expect(node(done)).toMatchObject({ stateReason: null, resumable: false, pauseReason: null });
  });

  it('thư mục theo tên, chat ở mục Chats, gốc ghim trước rồi mới nhất; con theo seq; badge thiếu danh tính', async () => {
    setup();
    addSession({ workflow: 'chat', state: 'waiting', waitingFor: 'input' });
    const loose = addSession({ updatedAt: 50 });
    const old = addSession({ project: P1, updatedAt: 10 });
    const pinned = addSession({ project: P1, updatedAt: 5, pinned: true });
    const recent = addSession({ project: P1, updatedAt: 30 });
    const c2 = addSession({ project: P1, parent: recent });
    const c1 = addSession({ project: P1, parent: recent, state: 'waiting', waitingFor: 'approval' });
    env.db.prepare('UPDATE sessions SET seq = 100 WHERE id = ?').run(c2);
    const t = await env.call('session.tree', {});
    expect(t.chats).toBe(1);
    expect(t.loose.roots.map((r) => r.id)).toEqual([loose]);
    expect(t.projects.map((p) => [p.project.name, p.health.identityMissing])).toEqual([['api', false], ['web-shop', true]]);
    const shop = t.projects[1];
    expect(shop?.roots.map((r) => r.id)).toEqual([pinned, recent, old]);
    expect(shop?.roots[1]).toMatchObject({ childCount: 2, needsYouDescendant: true, workflowId: 'fix', workflowTitle: 'Sửa lỗi' });
    expect(shop?.roots[1]?.children?.map((c) => c.id)).toEqual([c1, c2]);
    expect(t.projects[0]?.roots).toEqual([]);
  });

  it('F16 R24, AC-16-19: hỏi một thư mục → chỉ thư mục đó và số chat của nó', async () => {
    setup();
    addSession({ workflow: 'chat' });
    addSession({ workflow: 'chat', project: P1 });
    addSession({ workflow: 'chat', project: P1 });
    addSession({ workflow: 'chat', project: P2 });
    const own = addSession({ project: P1 });
    addSession({ project: P2 });
    const t = await env.call('session.tree', { projectId: P1 });
    expect(t.chats).toBe(2);
    expect(t.projects.map((p) => p.roots.map((r) => r.id))).toEqual([[own]]);
    expect((await env.call('session.tree', { projectId: null })).chats).toBe(1);
    expect((await env.call('session.tree', {})).chats).toBe(4);
  });

  it('AC-01-05: 120 gốc → trang 50 + "Xem thêm" 50 + 20; không trang nào quá 50', async () => {
    setup();
    for (let i = 0; i < 120; i++) addSession({ project: P1, updatedAt: 1000 - i });
    const first = await env.call('session.tree', {});
    const shop = first.projects.find((p) => p.project.id === P1);
    expect(shop?.roots).toHaveLength(50);
    const ids = new Set(shop?.roots.map((r) => r.id));
    let cursor = shop?.nextCursor ?? undefined;
    const sizes = [50];
    while (cursor) {
      // phiên mới chen vào giữa lúc tải không làm lệch trang (keyset)
      addSession({ project: P1, updatedAt: 5000 });
      const next = await env.call('session.tree', { projectId: P1, cursor });
      const f = next.projects[0];
      sizes.push(f?.roots.length ?? 0);
      for (const r of f?.roots ?? []) ids.add(r.id);
      cursor = f?.nextCursor ?? undefined;
    }
    expect(sizes).toEqual([50, 50, 20]);
    expect(ids.size).toBe(120);
  });

  it('nhóm không thuộc project phân trang riêng; session của project đã gỡ nằm ở nhóm này; cursor hỏng / thiếu projectId → invalid_input', async () => {
    setup();
    for (let i = 0; i < 55; i++) addSession({ updatedAt: i });
    env.db.prepare('UPDATE projects SET settings_json = ? WHERE id = ?').run(JSON.stringify({ removedAt: 1 }), P2);
    addSession({ project: P2, updatedAt: 1 });
    const t = await env.call('session.tree', {});
    expect(t.projects.map((p) => p.project.id)).toEqual([P1]);
    const next = await env.call('session.tree', { projectId: null, cursor: t.loose.nextCursor ?? '' });
    expect(next.loose.roots).toHaveLength(6);
    expect(next.projects).toEqual([]);
    expect((await env.callError('session.tree', { projectId: P1, cursor: 'xx' })).code).toBe('invalid_input');
    expect((await env.callError('session.tree', { cursor: t.loose.nextCursor })).code).toBe('invalid_input');
    expect((await env.callError('session.tree', { projectId: P2 })).code).toBe('not_found');
  });
});

describe('service-views/tree — lọc + tìm (F01 R7)', () => {
  it('bộ lọc: cần tôi (trừ chat rảnh), đang chạy, lỗi, đã lưu trữ; có lọc → chỉ thư mục có kết quả', async () => {
    setup();
    const need = addSession({ project: P1, state: 'waiting', waitingFor: 'input' });
    const run = addSession({ project: P1, state: 'running' });
    const queued = addSession({ state: 'queued' });
    const fail = addSession({ project: P2, state: 'failed' });
    const arch = addSession({ project: P2, state: 'failed', archived: true });
    addSession({ workflow: 'chat', state: 'waiting', waitingFor: 'input' });
    const ids = async (filter: 'needs_me' | 'running' | 'failed' | 'archived') => {
      const t = await env.call('session.tree', { filter });
      return [...t.loose.roots, ...t.projects.flatMap((p) => p.roots)].map((r) => r.id).sort();
    };
    expect(await ids('needs_me')).toEqual([need]);
    expect(await ids('running')).toEqual([queued, run].sort());
    expect(await ids('failed')).toEqual([fail]);
    expect(await ids('archived')).toEqual([arch]);
    expect((await env.call('session.tree', { filter: 'failed' })).projects.map((p) => p.project.id)).toEqual([P2]);
    expect((await env.call('session.tree', { filter: 'needs_me' })).chats).toBe(0);
    expect(matchesFilter({ state: 'running', waitingFor: null, archived: 1, workflowId: 'fix' }, 'all')).toBe(false);
  });

  it('tìm theo tiêu đề / yêu cầu / tên workflow, không phân biệt hoa thường và dấu', async () => {
    setup();
    const a = addSession({ project: P1, title: 'Thêm validate email' });
    const b = addSession({ project: P1, title: 'x', request: 'Sửa ĐĂNG NHẬP' });
    addSession({ project: P1, title: 'khác' });
    const t = await env.call('session.tree', { query: 'VALIDATE' });
    expect(t.projects[0]?.roots.map((r) => r.id)).toEqual([a]);
    expect((await env.call('session.tree', { query: 'dang nhap' })).projects[0]?.roots.map((r) => r.id)).toEqual([b]);
    expect((await env.call('session.tree', { query: 'sua loi' })).projects[0]?.roots).toHaveLength(3);
    expect(normalizeText('Đường')).toBe('duong');
  });

  it('AC-01-09 (NFR-02): 1 000 session, lọc theo từ khoá < 100 ms', async () => {
    setup();
    env.db.tx(() => {
      for (let i = 0; i < 1000; i++) addSession({ project: i % 2 ? P1 : P2, title: `Phiên số ${i} tính năng ${i % 7}`, request: 'yêu cầu dài '.repeat(20) });
    });
    await env.call('session.tree', { query: 'tính năng 3' });
    const { result: t, ms } = await fastest(() => env.call('session.tree', { query: 'tính năng 3' }));
    expect(t.projects.reduce((n, p) => n + p.roots.length, 0)).toBe(100);
    expect(ms).toBeLessThan(100);
  });
});

describe('service-views/tree — cây cha–con khi lọc (F01 R3, R7; dữ liệu parent_id dựng sẵn, plan Phase 2 §2)', () => {
  type Tree = { projects: { roots: { id: string; childCount: number; needsYouDescendant: boolean; children?: { id: string }[] }[] }[] };
  const rootsOf = async (input: object) => ((await env.call('session.tree', input)) as Tree).projects.flatMap((p) => p.roots);

  it('AC-01-03 (engine): con waiting(approval) → chấm cam phụ của cha; con waiting(children) hoặc chat rảnh không tính', async () => {
    setup();
    const parent = addSession({ project: P1, state: 'waiting', waitingFor: 'children' });
    addSession({ project: P1, parent, state: 'running' });
    const waiting = addSession({ project: P1, parent, state: 'waiting', waitingFor: 'approval' });
    addSession({ project: P1, parent, state: 'succeeded' });
    const other = addSession({ project: P1, state: 'waiting', waitingFor: 'children' });
    addSession({ project: P1, parent: other, state: 'waiting', waitingFor: 'children' });
    addSession({ project: P1, parent: other, workflow: 'chat', state: 'waiting', waitingFor: 'input' });
    const roots = await rootsOf({});
    expect(roots.find((r) => r.id === parent)).toMatchObject({ childCount: 3, needsYouDescendant: true });
    expect(roots.find((r) => r.id === other)).toMatchObject({ childCount: 2, needsYouDescendant: false });
    env.db.prepare("UPDATE sessions SET state = 'running', waiting_for = NULL WHERE id = ?").run(waiting);
    expect((await rootsOf({})).find((r) => r.id === parent)?.needsYouDescendant).toBe(false);
  });

  it('AC-01-04 (engine): "Cần tôi" → session cần người + cha (giữ ngữ cảnh), cha chỉ kèm con khớp, childCount đủ', async () => {
    setup();
    const parent = addSession({ project: P1, state: 'waiting', waitingFor: 'children' });
    addSession({ project: P1, parent, state: 'running' });
    const need = addSession({ project: P1, parent, state: 'waiting', waitingFor: 'approval' });
    addSession({ project: P1, parent, state: 'succeeded' });
    const alone = addSession({ project: P1, state: 'waiting', waitingFor: 'input' });
    addSession({ project: P1, state: 'running' });
    const roots = await rootsOf({ filter: 'needs_me' });
    expect(roots.map((r) => r.id).sort()).toEqual([alone, parent].sort());
    expect(roots.find((r) => r.id === parent)).toMatchObject({ childCount: 3, needsYouDescendant: true, children: [{ id: need }] });
    // Không lọc: đủ con (Phase 1 giữ nguyên).
    expect((await rootsOf({})).find((r) => r.id === parent)?.children).toHaveLength(3);
  });

  it('bộ lọc khác và ô tìm dùng cùng quy tắc (Q5): cha khớp mà không con nào khớp → không kèm con, childCount đủ', async () => {
    setup();
    const parent = addSession({ project: P1, title: 'Đợt sửa lỗi', state: 'failed' });
    const failedKid = addSession({ project: P1, parent, title: 'con A', state: 'failed' });
    addSession({ project: P1, parent, title: 'con B', state: 'succeeded' });
    expect((await rootsOf({ filter: 'failed' }))[0]).toMatchObject({ id: parent, childCount: 2, children: [{ id: failedKid }] });
    const byQuery = (await rootsOf({ query: 'con b' }))[0];
    expect(byQuery?.id).toBe(parent);
    expect(byQuery?.children?.map((c) => c.id)).toHaveLength(1);
    const onlyParent = (await rootsOf({ query: 'đợt sửa' }))[0];
    expect(onlyParent).toMatchObject({ id: parent, childCount: 2 });
    expect(onlyParent?.children).toBeUndefined();
  });

  it('AC-01-09 (NFR-02): 1 000 session có cha–con, lọc "Cần tôi" < 100 ms', async () => {
    setup();
    env.db.tx(() => {
      for (let i = 0; i < 250; i++) {
        const parent = addSession({ project: i % 2 ? P1 : P2, state: 'waiting', waitingFor: 'children', title: `Cha ${i}` });
        for (let k = 0; k < 3; k++) {
          addSession({ project: i % 2 ? P1 : P2, parent, state: k === 0 && i % 5 === 0 ? 'waiting' : 'running', waitingFor: k === 0 && i % 5 === 0 ? 'approval' : null });
        }
      }
    });
    await env.call('session.tree', { filter: 'needs_me' });
    const { result: roots, ms } = await fastest(() => rootsOf({ filter: 'needs_me' }));
    expect(roots).toHaveLength(50);
    expect(roots.every((r) => r.childCount === 3 && r.children?.length === 1)).toBe(true);
    expect(ms).toBeLessThan(100);
  });
});

describe('service-views/tree — rename / pin / archive (F01 R8)', () => {
  function port(): SessionPort & { cancelled: string[] } {
    const self = {
      cancelled: [] as string[],
      detail: (id: string) => detailOf(id),
      queueReason: () => null,
      cancel: async (id: string) => {
        self.cancelled.push(id);
        env.db.prepare("UPDATE sessions SET state = 'cancelled' WHERE id = ?").run(id);
      },
    };
    return self;
  }

  it('đổi tên / ghim → lưu và đẩy topic sessions; không nối module session → không đăng ký (router: not_implemented)', async () => {
    setup();
    const id = addSession({ project: P1 });
    await expect(env.callError('session.rename', { sessionId: id, title: 'Mới' })).rejects.toThrow(/chưa đăng ký/);
    env.close();
    const p = port();
    setup(p);
    const sid = addSession({ project: P1 });
    await env.call('session.rename', { sessionId: sid, title: 'Tên mới' });
    await env.call('session.pin', { sessionId: sid, pinned: true });
    const row = env.db.prepare('SELECT title, pinned FROM sessions WHERE id = ?').get<{ title: string; pinned: number }>(sid);
    expect(row).toEqual({ title: 'Tên mới', pinned: 1 });
    expect(env.published.map((x) => x.topic)).toEqual(['sessions', 'sessions']);
    expect(env.published[1]?.events[0]).toMatchObject({ type: 'session_upsert', projectId: P1, parentId: null, node: { id: sid, pinned: true, title: 'Tên mới' } });
    expect(await env.callError('session.pin', { sessionId: '01JF0000000000000000000000', pinned: true })).toMatchObject({ code: 'not_found' });
  });

  it('AC-01-06: lưu trữ session đang chạy → huỷ (luồng A) rồi lưu trữ trong một lệnh; session đã xong → chỉ lưu trữ', async () => {
    const p = port();
    setup(p);
    const running = addSession({ project: P1, state: 'running' });
    const done = addSession({ project: P1, state: 'succeeded' });
    await env.call('session.archive', { sessionId: running, archived: true });
    await env.call('session.archive', { sessionId: done, archived: true });
    expect(p.cancelled).toEqual([running]);
    const rows = env.db.prepare('SELECT id, state, archived FROM sessions ORDER BY seq').all<{ id: string; state: string; archived: number }>();
    expect(rows).toEqual([{ id: running, state: 'cancelled', archived: 1 }, { id: done, state: 'succeeded', archived: 1 }]);
    await env.call('session.archive', { sessionId: done, archived: false });
    expect((await env.call('session.tree', {})).projects.find((x) => x.project.id === P1)?.roots.map((r) => r.id)).toEqual([done]);
  });
});

describe('service-views/tree — lý do chờ của node (F01 R6, T-01-16)', () => {
  const SLOTS: QueueReason = { kind: 'slots', running: 2, max: 2 };
  const LOCK: QueueReason = { kind: 'exclusive_check', check: 'e2e', sessionSeq: 12 };

  /** `reasons`: id → lý do module session trả; `asked` = các session cây đã hỏi. */
  function setupReasons() {
    const reasons = new Map<string, QueueReason>();
    const asked: string[] = [];
    setup({ detail: detailOf, cancel: async () => {}, queueReason: (id) => (asked.push(id), reasons.get(id) ?? null) });
    return { reasons, asked };
  }

  it('AC-01-11 (engine): đọc cây → gốc `queued` và con `running` đang chờ có lý do; chỉ hỏi session có thể đang chờ', async () => {
    const { reasons, asked } = setupReasons();
    const queued = addSession({ project: P1, state: 'queued' });
    const parent = addSession({ state: 'waiting', waitingFor: 'children' });
    const child = addSession({ parent, state: 'running' });
    const busy = addSession({ state: 'running' });
    for (const state of ['succeeded', 'failed', 'paused', 'cancelled']) addSession({ state });
    reasons.set(queued, SLOTS).set(child, LOCK);
    const t = await env.call('session.tree', {});
    expect(t.projects.flatMap((p) => p.roots)).toMatchObject([{ id: queued, queueReason: SLOTS }]);
    const loose = (id: string) => t.loose.roots.find((r) => r.id === id);
    expect(loose(parent)).toMatchObject({ queueReason: null, children: [{ id: child, queueReason: LOCK }] });
    expect(loose(busy)?.queueReason).toBeNull();
    expect(new Set(asked)).toEqual(new Set([queued, child, busy]));
  });

  it('F01 R6, R8: đổi tên / ghim session đang chờ → node đẩy lên topic `sessions` vẫn giữ lý do', async () => {
    const { reasons } = setupReasons();
    const id = addSession({ state: 'queued' });
    reasons.set(id, SLOTS);
    await env.call('session.rename', { sessionId: id, title: 'Tên mới' });
    await env.call('session.pin', { sessionId: id, pinned: true });
    expect(env.published.map((x) => x.events[0])).toMatchObject([{ node: { title: 'Tên mới', queueReason: SLOTS } }, { node: { pinned: true, queueReason: SLOTS } }]);
  });

  it('chưa nối module session → không có lý do, cây vẫn đọc được', async () => {
    setup();
    addSession({ state: 'queued' });
    expect((await env.call('session.tree', {})).loose.roots).toMatchObject([{ state: 'queued', queueReason: null }]);
  });
});

describe('service-views/tree — branch / prUrl của node (F01 R8, AC-01-13 engine; T-01-09)', () => {
  const PR = 'https://github.example/o/r/pull/7';
  const SHA = 'a'.repeat(40);
  let run = 0;
  const workspace = (id: string, ws: unknown) =>
    env.db.prepare('UPDATE sessions SET workspace_json = ? WHERE id = ?').run(typeof ws === 'string' ? ws : JSON.stringify(ws), id);
  /** Step run có output; `out` là object → JSON. */
  const stepRun = (sessionId: string, stepId: string, out: unknown) => {
    run++;
    env.db.prepare(`INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state, output_json) VALUES (?, ?, ?, 1, 1, ?, ?)`)
      .run(newUlid(1_800_000_000_000 + run), sessionId, stepId, out === null ? 'failed' : 'passed', out === null ? null : JSON.stringify(out));
  };
  const pr = (kind: 'pr' | 'compare' | 'local', url?: string) => ({ kind, ...(url ? { url } : {}), pushedSha: SHA });
  type Node = { id: string; branch: string | null; prUrl: string | null; children?: Node[] };
  const nodesOf = async (input: object = {}) => {
    const t = (await env.call('session.tree', input)) as { loose: { roots: Node[] }; projects: { roots: Node[] }[] };
    const all = [...t.loose.roots, ...t.projects.flatMap((p) => p.roots)].flatMap((r) => [r, ...(r.children ?? [])]);
    return new Map(all.map((n) => [n.id, { branch: n.branch, prUrl: n.prUrl }]));
  };

  it('AC-01-13 (engine): branch từ workspace_json.branch; prUrl từ output git.pr mới nhất, chỉ kind pr + https; cả gốc lẫn con', async () => {
    setup();
    const root = addSession({ project: P1, workflow: 'pr' });
    const child = addSession({ project: P1, parent: root, workflow: 'pr' });
    const compareLast = addSession({ project: P1, workflow: 'pr' });
    const http = addSession({ workflow: 'pr' });
    const local = addSession({ workflow: 'pr' });
    const notPrStep = addSession({ workflow: 'pr' });
    const noWs = addSession({ workflow: 'pr' });
    const badWs = addSession({ workflow: 'fix' });
    workspace(root, { path: 'D:/w/.aidev/wt/1', branch: 'aidev/dev-a/1-sua-loi', baseBranch: 'main' });
    workspace(child, { branch: 'aidev/dev-a/2-con' });
    workspace(compareLast, { branch: 'aidev/dev-a/3-x' });
    workspace(http, { branch: 'main' });
    workspace(badWs, '{hỏng');
    // Gốc: compare trước, PR sau, rồi một lần chạy lỗi không có output → vẫn lấy PR (output mới nhất).
    stepRun(root, 'pr', pr('compare', 'https://github.example/o/r/compare/main...x'));
    stepRun(root, 'pr', pr('pr', PR));
    stepRun(root, 'pr', null);
    stepRun(child, 'pr', pr('pr', `${PR}0`));
    // PR trước, compare sau → lấy bản mới nhất (compare) → null.
    stepRun(compareLast, 'pr', pr('pr', PR));
    stepRun(compareLast, 'pr', pr('compare', 'https://github.example/o/r/compare/main...y'));
    stepRun(http, 'pr', pr('pr', 'http://git.local/o/r/pull/1'));
    stepRun(local, 'pr', pr('local'));
    // Output giống PR nhưng của bước agent (không phải `git.pr`) → không tính.
    stepRun(notPrStep, 'code', pr('pr', PR));
    const got = await nodesOf();
    expect(got.get(root)).toEqual({ branch: 'aidev/dev-a/1-sua-loi', prUrl: PR });
    expect(got.get(child)).toEqual({ branch: 'aidev/dev-a/2-con', prUrl: `${PR}0` });
    expect(got.get(compareLast)).toEqual({ branch: 'aidev/dev-a/3-x', prUrl: null });
    // Branch ngoài namespace `aidev/<user>/…` (không phải của session) → null; URL http → null.
    expect(got.get(http)).toEqual({ branch: null, prUrl: null });
    expect(got.get(local)).toEqual({ branch: null, prUrl: null });
    expect(got.get(notPrStep)).toEqual({ branch: null, prUrl: null });
    expect(got.get(noWs)).toEqual({ branch: null, prUrl: null });
    expect(got.get(badWs)).toEqual({ branch: null, prUrl: null });
    // Có lọc: con khớp hiện dưới cha, vẫn mang prUrl.
    env.db.prepare("UPDATE sessions SET state = 'failed' WHERE id = ?").run(child);
    expect((await nodesOf({ filter: 'failed' })).get(child)).toEqual({ branch: 'aidev/dev-a/2-con', prUrl: `${PR}0` });
    // Output git.pr hỏng (không đúng schema / không phải JSON) → null, không lỗi cả cây.
    stepRun(root, 'pr', { kind: 'pr', url: PR });
    expect((await nodesOf()).get(root)?.prUrl).toBeNull();
    env.db.prepare("UPDATE step_runs SET output_json = '{hỏng' WHERE rowid = (SELECT MAX(rowid) FROM step_runs)").run();
    expect((await nodesOf()).get(root)?.prUrl).toBeNull();
  });

  it('AC-01-13 (engine): topic sessions do read model đẩy (đổi tên) mang branch / prUrl của node và con', async () => {
    setup({ detail: (id) => detailOf(id), cancel: () => Promise.resolve(), queueReason: () => null });
    const root = addSession({ project: P1, workflow: 'pr' });
    const child = addSession({ project: P1, parent: root, workflow: 'pr' });
    workspace(root, { branch: 'aidev/dev-a/1-sua-loi' });
    stepRun(root, 'pr', pr('pr', PR));
    stepRun(child, 'pr', pr('pr', `${PR}1`));
    await env.call('session.rename', { sessionId: root, title: 'Tên mới' });
    expect(env.published[0]?.events[0]).toMatchObject({
      type: 'session_upsert', node: { id: root, branch: 'aidev/dev-a/1-sua-loi', prUrl: PR, children: [{ id: child, branch: null, prUrl: `${PR}1` }] },
    });
  });

  it('AC-01-09 (NFR-02), INV-11: 1 000 session có branch + nhiều lần chạy git.pr, lọc theo từ khoá < 100 ms (một truy vấn PR cho cả trang)', async () => {
    setup();
    env.db.tx(() => {
      for (let i = 0; i < 1000; i++) {
        const id = addSession({ project: i % 2 ? P1 : P2, workflow: 'pr', title: `Phiên số ${i} tính năng ${i % 7}`, request: 'yêu cầu dài '.repeat(20) });
        workspace(id, { branch: `aidev/dev-a/${i}-x` });
        stepRun(id, 'code', { text: 'xong' });
        stepRun(id, 'pr', pr('compare', 'https://github.example/o/r/compare/main...x'));
        stepRun(id, 'pr', pr('pr', `${PR}${i}`));
      }
    });
    await env.call('session.tree', { query: 'tính năng 3' });
    const { result, ms } = await fastest(() => env.call('session.tree', { query: 'tính năng 3' }));
    const t = result as { projects: { roots: Node[] }[] };
    const roots = t.projects.flatMap((p) => p.roots);
    expect(roots).toHaveLength(100);
    expect(roots.every((r) => r.prUrl?.startsWith(PR) && r.branch?.startsWith('aidev/dev-a/'))).toBe(true);
    expect(ms).toBeLessThan(100);
  });
});
