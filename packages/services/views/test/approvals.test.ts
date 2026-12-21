// T-09-07: `approvals.pending` (F09 R7, F16 R13) — chỉ bản ghi `pending`, cũ nhất trước (theo ULID = thời điểm tạo),
// tên session (rỗng → `#seq`), loại / tiêu đề / hết hạn từ payload, cursor, `limit` ≤ 100 (INV-11).
// T-09-13: `approval.get` (F09 R8) — một dòng đủ vẽ thẻ: pending / decided (quyết định + comment + decided_at) / expired.
import { ApiFailure, type ApprovalSummary, type ApprovalView } from '@aidev/contracts';
import { newId } from '@aidev/kernel';
import { harness, type Harness } from '@aidev/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { registerApprovalViewHandlers, ulidTime } from '../src/approvals.ts';

const P1 = '01JF00000000000000000000P1';
const S1 = '01JF00000000000000000000S1';
const S2 = '01JF00000000000000000000S2';
const R7 = '01JF00000000000000000000R7';
const R8 = '01JF00000000000000000000R8';
const T0 = Date.UTC(2026, 11, 18, 9);

let h: Harness | undefined;
afterEach(() => {
  h?.db.close();
  h = undefined;
});

function seed(): Harness {
  const x = harness();
  h = x;
  registerApprovalViewHandlers(x.router);
  x.db.prepare("INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('snap', '{}', 1)").run();
  x.db.prepare("INSERT INTO projects (id, name, path, created_at) VALUES (?, 'p1', '/p1', 1)").run(P1);
  for (const [id, seq, project, title] of [[S1, 7, P1, 'Sửa đăng nhập'], [S2, 8, null, '']] as const) {
    x.db.prepare(`INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, params_json, state, created_at, updated_at)
      VALUES (?, ?, ?, 'snap', ?, '{}', 'waiting', 1, 1)`).run(id, seq, project, title);
    x.db.prepare(`INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state) VALUES (?, ?, 'approve', 1, 1, 'running')`)
      .run(`01JF00000000000000000000R${seq}`, id);
  }
  return x;
}

const changes = (title: string, expiresAt: number | null) =>
  ({ kind: 'changes', title, expiresAt, show: ['diff'], onChanges: null, headSha: null, baseStatus: null, scopeDrift: null });
const input = (title: string) =>
  ({ kind: 'input', title, expiresAt: null, question: 'Tên nhánh?', schema: { name: { type: 'string' } } });

/** Ghi một bản ghi `approvals` như `service-review` (id = ULID tại mốc `at`). */
function add(x: Harness, at: number, sessionId: string, state: string, payload: { kind: string }, raw?: string): string {
  const id = newId(at);
  x.db.prepare(`INSERT INTO approvals (id, session_id, step_run_id, kind, state, payload_json) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(id, sessionId, sessionId === S1 ? R7 : R8, payload.kind, state, raw ?? JSON.stringify(payload));
  return id;
}

type Page = { items: ApprovalSummary[]; nextCursor: string | null };
const pending = (input: Record<string, unknown> = {}) => (h as Harness).call<Page>('approvals.pending', input);

async function failure(p: Promise<unknown>) {
  const e = await p.then(() => null, (err: unknown) => err);
  return e instanceof ApiFailure ? e.error : e;
}

describe('approvals.pending (F09 R7, T-09-07)', () => {
  it('ulidTime: giải đúng 48 bit thời gian của ULID', () => {
    expect(ulidTime(newId(T0))).toBe(T0);
    expect(ulidTime(newId(0))).toBe(0);
    expect(ulidTime('7ZZZZZZZZZ0000000000000000')).toBe(2 ** 48 - 1);
  });

  it('F16 R13: chỉ pending, cũ nhất trước (ghi không theo thứ tự), đủ trường tóm tắt; session tiêu đề rỗng → #seq', async () => {
    const x = seed();
    const newer = add(x, T0 + 2000, S2, 'pending', input('Hỏi tên nhánh'));
    add(x, T0 - 5000, S1, 'decided', changes('Đã duyệt', null));
    add(x, T0 - 4000, S1, 'expired', changes('Hết hạn', T0 - 1));
    add(x, T0 - 3000, S1, 'cancelled', changes('Huỷ', null));
    const oldest = add(x, T0, S1, 'pending', changes('Duyệt thay đổi', T0 + 3_600_000));
    const out = await pending();
    expect(out.nextCursor).toBeNull();
    expect(out.items).toEqual([
      { id: oldest, sessionId: S1, sessionTitle: 'Sửa đăng nhập', projectId: P1, kind: 'changes', title: 'Duyệt thay đổi', createdAt: T0, expiresAt: T0 + 3_600_000 },
      { id: newer, sessionId: S2, sessionTitle: '#8', projectId: null, kind: 'input', title: 'Hỏi tên nhánh', createdAt: T0 + 2000, expiresAt: null },
    ]);
  });

  it('INV-11: trang theo `limit`, cursor = id cuối, không trùng / sót; limit > 100 → invalid_input; không có → trang rỗng', async () => {
    const x = seed();
    expect(await pending()).toEqual({ items: [], nextCursor: null });
    const ids = Array.from({ length: 5 }, (_, i) => add(x, T0 + i, i % 2 ? S1 : S2, 'pending', changes(`A${i}`, null)));
    const p1 = await pending({ limit: 2 });
    expect(p1.items.map((a) => a.id)).toEqual(ids.slice(0, 2));
    expect(p1.nextCursor).toBe(ids[1]);
    const p2 = await pending({ limit: 2, cursor: p1.nextCursor });
    expect(p2.items.map((a) => a.id)).toEqual(ids.slice(2, 4));
    const p3 = await pending({ limit: 2, cursor: p2.nextCursor });
    expect(p3).toEqual({ items: [expect.objectContaining({ id: ids[4] })], nextCursor: null });
    // Đúng `limit` dòng còn lại → hết trang, không trả cursor thừa.
    expect((await pending({ limit: 5 })).nextCursor).toBeNull();
    expect(await failure(pending({ limit: 101 }))).toBeInstanceOf(Error);
  });

  it('cursor sai dạng → invalid_input; payload hỏng / lệch kind → internal', async () => {
    const x = seed();
    expect(await failure(pending({ cursor: 'abc' }))).toMatchObject({ code: 'invalid_input', reason: 'cursor' });
    const id = add(x, T0, S1, 'pending', { kind: 'input' }, JSON.stringify(changes('Lệch', null)));
    expect(await failure(pending())).toMatchObject({ code: 'internal', reason: 'approval_invalid' });
    x.db.prepare('UPDATE approvals SET kind = ?, payload_json = ? WHERE id = ?').run('changes', '{not json', id);
    expect(await failure(pending())).toMatchObject({ code: 'internal', reason: 'approval_invalid' });
  });
});

const get = (approvalId: string) => (h as Harness).call<ApprovalView>('approval.get', { approvalId });
const decide = (x: Harness, id: string, decision: string | null, comment: string | null, decidedAt: number | null, state = 'decided') =>
  x.db.prepare('UPDATE approvals SET state = ?, decision = ?, comment = ?, decided_at = ? WHERE id = ?').run(state, decision, comment, decidedAt, id);

describe('approval.get (F09 R8, T-09-13)', () => {
  it('AC-09-08 (engine: chỉ đọc): pending → tóm tắt + stepRunId + payload, decision null; không đổi bản ghi', async () => {
    const x = seed();
    const id = add(x, T0, S1, 'pending', changes('Duyệt thay đổi', T0 + 60_000));
    const before = x.db.prepare('SELECT * FROM approvals WHERE id = ?').get(id);
    expect(await get(id)).toEqual({
      approval: { id, sessionId: S1, sessionTitle: 'Sửa đăng nhập', projectId: P1, kind: 'changes', title: 'Duyệt thay đổi', createdAt: T0, expiresAt: T0 + 60_000 },
      stepRunId: R7,
      state: 'pending',
      payload: changes('Duyệt thay đổi', T0 + 60_000),
      decision: null,
    });
    expect(x.db.prepare('SELECT * FROM approvals WHERE id = ?').get(id)).toEqual(before);
  });

  it('F09 R8: decided → quyết định / comment / decidedAt nguyên cột (submit: comment là JSON giá trị form); expired → decision null', async () => {
    const x = seed();
    const review = add(x, T0, S1, 'pending', changes('Duyệt', null));
    decide(x, review, 'request_changes', 'Thiếu test', T0 + 5000);
    expect(await get(review)).toMatchObject({ state: 'decided', decision: { decision: 'request_changes', comment: 'Thiếu test', decidedAt: T0 + 5000 } });
    const form = add(x, T0 + 1, S2, 'pending', input('Hỏi tên nhánh'));
    decide(x, form, 'submit', '{"name":"feat/x"}', T0 + 6000);
    expect(await get(form)).toMatchObject({
      approval: { sessionTitle: '#8', kind: 'input' }, stepRunId: R8, state: 'decided',
      payload: { kind: 'input', question: 'Tên nhánh?' },
      decision: { decision: 'submit', comment: '{"name":"feat/x"}', decidedAt: T0 + 6000 },
    });
    const old = add(x, T0 + 2, S1, 'expired', changes('Hết hạn', T0 + 10));
    expect(await get(old)).toMatchObject({ state: 'expired', decision: null, approval: { expiresAt: T0 + 10 } });
  });

  it('không có → not_found; decided thiếu decision / decided_at, state lạ, payload lệch kind → internal', async () => {
    const x = seed();
    expect(await failure(get(newId(T0)))).toMatchObject({ code: 'not_found', reason: 'approval_not_found' });
    const id = add(x, T0, S1, 'pending', changes('Duyệt', null));
    decide(x, id, null, null, T0);
    expect(await failure(get(id))).toMatchObject({ code: 'internal', reason: 'approval_invalid' });
    decide(x, id, 'approve', null, null);
    expect(await failure(get(id))).toMatchObject({ code: 'internal', reason: 'approval_invalid' });
    decide(x, id, 'bogus', null, T0);
    expect(await failure(get(id))).toMatchObject({ code: 'internal', reason: 'approval_invalid' });
    decide(x, id, null, null, null, 'waiting');
    expect(await failure(get(id))).toMatchObject({ code: 'internal', reason: 'approval_invalid' });
    decide(x, id, null, null, null, 'pending');
    x.db.prepare("UPDATE approvals SET kind = 'plan' WHERE id = ?").run(id);
    expect(await failure(get(id))).toMatchObject({ code: 'internal', reason: 'approval_invalid' });
  });
});
