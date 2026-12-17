import type { SessionDetail } from '@aidev/contracts';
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

interface Opts {
  project?: string | null;
  parent?: string | null;
  state?: string;
  waitingFor?: string | null;
  workflow?: 'chat' | 'fix';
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
  db.prepare("INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('chat', ?, 1)").run(JSON.stringify({ isolationLevel: 'A', source: 'builtin', workflow: { id: 'chat', title: 'Chat' } }));
  db.prepare("INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('fix', ?, 1)").run(JSON.stringify({ isolationLevel: 'A', source: 'builtin', workflow: { id: 'fix', title: 'Sửa lỗi' } }));
  db.prepare("INSERT INTO projects (id, name, path, created_at, settings_json) VALUES (?, 'web-shop', 'D:/w', 1, ?)")
    .run(P1, JSON.stringify({ identity: null }));
  db.prepare("INSERT INTO projects (id, name, path, created_at, settings_json) VALUES (?, 'api', 'D:/a', 2, ?)")
    .run(P2, JSON.stringify({ identity: { name: 'a', email: 'a@x' } }));
  registerTreeViewHandlers(env.router, port ? { sessions: port } : {});
}

describe('service-views/tree — session.tree (F01 R1, R4, R9)', () => {
  it('F01 §6: node có stateReason + resumable cùng cách suy ra với SessionDetail (failInfo), cả gốc lẫn con', async () => {
    setup();
    const root = addSession({ project: P1, state: 'failed' });
    const child = addSession({ project: P1, parent: root, state: 'failed' });
    const paused = addSession({ project: P1, state: 'paused' });
    const done = addSession({ project: P1 });
    env.db.prepare("UPDATE sessions SET state_reason = 'interrupted', resumable = 1 WHERE id = ?").run(root);
    env.db.prepare("UPDATE sessions SET state_reason = 'budget_exceeded', resumable = 0 WHERE id = ?").run(child);
    env.db.prepare('UPDATE sessions SET resumable = 1 WHERE id = ?').run(paused);
    const t = (await env.call('session.tree', {})) as { projects: { roots: { id: string; stateReason?: unknown; resumable?: unknown; children?: { id: string }[] }[] }[] };
    const roots = t.projects.flatMap((p) => p.roots);
    const node = (id: string) => roots.find((r) => r.id === id);
    expect(node(root)).toMatchObject({ stateReason: 'interrupted', resumable: true, children: [{ id: child, stateReason: 'budget_exceeded', resumable: false }] });
    expect(node(paused)).toMatchObject({ stateReason: null, resumable: true });
    expect(node(done)).toMatchObject({ stateReason: null, resumable: false });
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
    const t0 = performance.now();
    const t = await env.call('session.tree', { query: 'tính năng 3' });
    const ms = performance.now() - t0;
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
    const t0 = performance.now();
    const roots = await rootsOf({ filter: 'needs_me' });
    const ms = performance.now() - t0;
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
