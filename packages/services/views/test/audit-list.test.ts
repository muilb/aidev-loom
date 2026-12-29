// T-13-05: `audit.list` (F13 R5) — lọc theo project / session / loại / actor (`agent` = mọi vai trò) / khoảng thời gian,
// `id` giảm dần, cursor, ≤ 200 mỗi trang (INV-11), kèm `#seq` + tiêu đề session; `auditEventQuery` cho `audit.export`.
import { ApiFailure, AUDIT_PAGE_MAX, AuditEventViewSchema, pageSchema, type AuditEventView, type EventActor } from '@aidev/contracts';
import { harness, type Harness } from '@aidev/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { auditEventQuery } from '../src/audit-list.ts';
import { registerTreeViewHandlers } from '../src/tree.ts';

const P1 = '01JF00000000000000000000P1';
const P2 = '01JF00000000000000000000P2';
const S1 = '01JF00000000000000000000S1';
const S2 = '01JF00000000000000000000S2';
const CHAT = '01JF00000000000000000000S3';
const DAY = 24 * 60 * 60 * 1000;
const DEC_1 = Date.UTC(2026, 11, 1);

let h: Harness | undefined;
afterEach(() => {
  h?.db.close();
  h = undefined;
});

function seed(): Harness {
  const x = harness();
  h = x;
  registerTreeViewHandlers(x.router);
  x.db.prepare("INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('snap-audit', ?, 1)")
    .run(JSON.stringify({ isolationLevel: 'A', source: 'built-in', workflow: { schema: 'aidev/workflow@1', id: 'f', title: 'F', steps: [] } }));
  for (const [id, path] of [[P1, '/p1'], [P2, '/p2']]) x.db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, 1)').run(id, id, path);
  for (const [id, seq, project, title] of [[S1, 7, P1, 'Sửa đăng nhập'], [S2, 8, P2, 'Thêm API'], [CHAT, 9, null, 'Chat']] as const) {
    x.db.prepare(`INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, params_json, state, created_at, updated_at)
      VALUES (?, ?, ?, 'snap-audit', ?, '{}', 'running', 1, 1)`).run(id, seq, project, title);
  }
  return x;
}

/** Ghi event thật qua EventLog (đã niêm phong) tại mốc `ts`. */
function emit(x: Harness, ts: number, type: string, actor: EventActor, sessionId: string | null, payload: Record<string, unknown> = {}): number {
  x.clock.t = ts;
  return x.services.events.transact((e) => e({ type: type as never, actor, sessionId, payload }).id);
}

const Page = pageSchema(AuditEventViewSchema, AUDIT_PAGE_MAX);
async function list(input: Record<string, unknown> = {}): Promise<{ items: AuditEventView[]; nextCursor: string | null }> {
  return Page.parse(await h?.call('audit.list', input));
}
const ids = (items: readonly AuditEventView[]) => items.map((e) => e.id);

describe('audit.list (F13 R5, T-13-05)', () => {
  it('AC-13-04 (engine): lọc `policy_override` tháng này → đúng các lần override kèm lý do, mới nhất trước', async () => {
    const x = seed();
    emit(x, DEC_1 - 1, 'policy_override', 'user', S1, { reason: 'tháng trước' });
    const a = emit(x, DEC_1, 'policy_override', 'user', S1, { rule: 'protected_paths', reason: 'đổi CI có duyệt' });
    emit(x, DEC_1 + DAY, 'policy_result', 'check', S1, { ok: false });
    const b = emit(x, DEC_1 + 5 * DAY, 'policy_override', 'user', S2, { rule: 'max_diff_lines', reason: 'đổi tên hàng loạt' });
    const out = await list({ filter: { types: ['policy_override'], from: DEC_1, to: DEC_1 + 31 * DAY - 1 } });
    expect(ids(out.items)).toEqual([b, a]);
    expect(out.items.map((e) => (e.payload as { reason: string }).reason)).toEqual(['đổi tên hàng loạt', 'đổi CI có duyệt']);
    expect(out.items[0]).toMatchObject({ type: 'policy_override', actor: 'user', sessionId: S2, session: { seq: 8, title: 'Thêm API', projectId: P2 } });
    expect(out.nextCursor).toBeNull();
  });

  it('F13 R5: lọc project (gồm event không session có `payload.projectId`), session, actor `agent` = mọi vai trò, nhiều loại', async () => {
    const x = seed();
    const reg = emit(x, 10, 'project_registered', 'user', null, { projectId: P1, name: 'p1', path: '/p1', warnings: [] });
    emit(x, 11, 'project_registered', 'user', null, { projectId: P2, name: 'p2', path: '/p2', warnings: [] });
    const coder = emit(x, 12, 'step_started', 'agent:coder', S1, { stepId: 'code' });
    const rev = emit(x, 13, 'step_started', 'agent:reviewer', S2, { stepId: 'review' });
    const user = emit(x, 14, 'session_state', 'user', S1, { state: 'paused' });
    const chat = emit(x, 15, 'step_finished', 'agent:coder', CHAT, { stepId: 'chat' });
    const sys = emit(x, 16, 'settings_changed', 'system', null, { keys: ['locale'] });
    expect(ids((await list({ filter: { projectId: P1 } })).items)).toEqual([user, coder, reg]);
    expect(ids((await list({ filter: { sessionId: S1 } })).items)).toEqual([user, coder]);
    expect(ids((await list({ filter: { actor: 'agent' } })).items)).toEqual([chat, rev, coder]);
    expect(ids((await list({ filter: { actor: 'agent:reviewer' } })).items)).toEqual([rev]);
    expect(ids((await list({ filter: { actor: 'user', projectId: P1 } })).items)).toEqual([user, reg]);
    expect(ids((await list({ filter: { types: ['step_started', 'settings_changed'] } })).items)).toEqual([sys, rev, coder]);
    const all = (await list()).items;
    expect(all).toHaveLength(7);
    expect(all.find((e) => e.id === sys)?.session).toBeNull();
    expect(all.find((e) => e.id === chat)?.session).toEqual({ seq: 9, title: 'Chat', projectId: null });
  });

  it('F13 R5: `from` và `to` tính cả hai đầu, đúng mốc (review #259)', async () => {
    const x = seed();
    emit(x, 99, 'policy_override', 'user', S1, { reason: 'trước from' });
    const atFrom = emit(x, 100, 'policy_override', 'user', S1, { reason: 'đúng from' });
    const atTo = emit(x, 200, 'policy_override', 'user', S1, { reason: 'đúng to' });
    emit(x, 201, 'policy_override', 'user', S1, { reason: 'sau to' });
    expect(ids((await list({ filter: { from: 100, to: 200 } })).items)).toEqual([atTo, atFrom]);
    expect(ids((await list({ filter: { from: 200, to: 200 } })).items)).toEqual([atTo]);
  });

  it('F13 R5: lọc project theo `payload.projectId` chỉ áp cho event không gắn session (review #259)', async () => {
    const x = seed();
    const own = emit(x, 10, 'step_started', 'agent:coder', S1, { stepId: 'code' });
    emit(x, 11, 'project_updated', 'user', S2, { projectId: P1, changes: {} });
    emit(x, 12, 'project_updated', 'user', CHAT, { projectId: P1, changes: {} });
    const loose = emit(x, 13, 'project_updated', 'user', null, { projectId: P1, changes: {} });
    expect(ids((await list({ filter: { projectId: P1 } })).items)).toEqual([loose, own]);
  });

  it('INV-11: cursor theo `id` giảm dần đi hết không trùng không sót; limit > 200 và cursor sai → `invalid_input`', async () => {
    const x = seed();
    const made = Array.from({ length: 7 }, (_, i) => emit(x, 100 + i, 'step_started', 'agent:coder', S1, { stepId: `s${i}` }));
    const seen: number[] = [];
    let cursor: string | null | undefined;
    do {
      const out = await list({ limit: 3, ...(cursor ? { cursor } : {}) });
      expect(out.items.length).toBeLessThanOrEqual(3);
      seen.push(...ids(out.items));
      cursor = out.nextCursor;
    } while (cursor);
    expect(seen).toEqual([...made].reverse());
    await expect(list({ limit: AUDIT_PAGE_MAX + 1 })).rejects.toThrow();
    for (const bad of ['abc', '0', '-1', '1e3']) {
      await expect(list({ cursor: bad })).rejects.toSatisfy((e) => e instanceof ApiFailure && e.error.code === 'invalid_input');
    }
  });

  it('`auditEventQuery` (cho `audit.export`): cùng bộ lọc → cùng tập event với `audit.list`; không lọc → mọi event', async () => {
    const x = seed();
    emit(x, 1, 'step_started', 'agent:coder', S1);
    emit(x, 2, 'policy_override', 'user', S1, { reason: 'r' });
    emit(x, 3, 'policy_override', 'user', S2, { reason: 'r' });
    emit(x, 4, 'project_updated', 'user', null, { projectId: P1, changes: {} });
    const filter = { projectId: P1, types: ['policy_override', 'project_updated', 'policy_override'] as const, from: 2 };
    const q = auditEventQuery({ ...filter, types: [...filter.types] });
    const exported = x.db.prepare(`SELECT e.id ${q.sql} ORDER BY e.id`).all<{ id: number }>(...q.params).map((r) => r.id);
    expect(exported).toEqual([...ids((await list({ filter })).items)].reverse());
    expect(exported).toHaveLength(2);
    const none = auditEventQuery({});
    expect(none.params).toEqual([]);
    expect(x.db.prepare(`SELECT COUNT(*) AS n ${none.sql}`).get<{ n: number }>()?.n).toBe(4);
  });
});
