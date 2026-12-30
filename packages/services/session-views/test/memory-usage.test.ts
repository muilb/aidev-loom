// T-03-26: `session.memoryUsage` (F03 R14, AC-03-13 phần engine) — `memory_usage` nhóm theo step run, mới nhất trước,
// lọc `stepRunId`, cursor, ≤ 500 bản ghi mỗi step run (INV-11); `level` từ `memory:` của bước, vắng → cấu hình snapshot.
import { ApiFailure, SESSION_MEMORY_RECORDS_MAX, SessionMemoryUsageGroupSchema, pageSchema, type SessionMemoryUsageGroup } from '@aidev/contracts';
import { harness, type Harness } from '@aidev/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { registerSessionViewHandlers } from '../src/index.ts';

const SESSION = '01JF0000000000000000000M01';
const OTHER = '01JF0000000000000000000M02';
let h: Harness | undefined;
afterEach(() => {
  h?.db.close();
  h = undefined;
});

const agent = (memory?: unknown) => ({ role: 'coder', profile: 'read-only', prompt: 'x', ...(memory === undefined ? {} : { memory }) });
const STEPS = [
  { id: 'plan', uses: 'agent', with: agent({ level: 'lean' }) },
  { id: 'code', uses: 'agent', with: agent() },
  { id: 'review', uses: 'agent', with: agent('off') },
];
let snapSeq = 0;
function seed(memoryConfig: unknown = { level: 'deep' }): Harness {
  h = harness();
  registerSessionViewHandlers(h.router);
  const hash = `snap-mem-${++snapSeq}`;
  const wf = { schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', steps: STEPS };
  h.db.prepare('INSERT INTO workflow_snapshots (hash, workflow_json, memory_config_json, created_at) VALUES (?, ?, ?, 1)')
    .run(hash, JSON.stringify({ isolationLevel: 'A', source: 'built-in', workflow: wf }), memoryConfig === null ? null : JSON.stringify(memoryConfig));
  for (const id of [SESSION, OTHER]) {
    h.db.prepare(`INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, created_at, updated_at)
      VALUES (?, ?, ?, 't', '{}', 'running', 1, 1)`).run(id, id === SESSION ? 1 : 2, hash);
  }
  return h;
}

let runSeq = 0;
function run(x: Harness, stepId: string, session = SESSION): string {
  const id = `01JF00000000000000000R${String(++runSeq).padStart(4, '0')}`;
  x.db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state) VALUES (?, ?, ?, 1, 1, 'passed')").run(id, session, stepId);
  return id;
}

let useSeq = 0;
/** Một dòng `memory_usage`: mặc định là mục được chèn (kind injected) hợp lệ. */
function usage(x: Harness, stepRunId: string, more: Record<string, unknown> = {}, createdAt = 100 + useSeq): void {
  const r = {
    kind: 'injected', unit_id: `u${++useSeq}`, scope: 'team', tier: 'semantic', tokens_est: 40, decision_id: null, strategy: 'bm25@1',
    mode: 'active', level: 'summary', score: 0.5, signals_json: JSON.stringify([{ name: 'bm25', value: 0.5 }]), reason: 'engine',
    bytes_read: null, ...more,
  };
  x.db.prepare(`INSERT INTO memory_usage (id, step_run_id, kind, unit_id, scope, tier, tokens_est, decision_id, strategy, mode, level, score,
    signals_json, reason, bytes_read, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(`mu${String(useSeq).padStart(5, '0')}`, stepRunId, r.kind, r.unit_id, r.scope, r.tier, r.tokens_est, r.decision_id, r.strategy, r.mode,
      r.level, r.score, r.signals_json, r.reason, r.bytes_read, createdAt);
}

const Page = pageSchema(SessionMemoryUsageGroupSchema, 50);
async function page(input: Record<string, unknown> = {}): Promise<{ items: SessionMemoryUsageGroup[]; nextCursor: string | null }> {
  return Page.parse(await h?.call('session.memoryUsage', { sessionId: SESSION, ...input }));
}

describe('service-session-views/memory-usage — session.memoryUsage (T-03-26, F03 R14)', () => {
  it('AC-03-13: nhóm theo step run, mới nhất trước; bản ghi nguyên văn (chèn, shadow, cắt vì trần, agent tự đọc)', async () => {
    const x = seed();
    const a = run(x, 'plan');
    usage(x, a, { mode: 'shadow', unit_id: 'shadow-1' }, 50);
    usage(x, a, { reason: 'budget', level: 'map', score: null }, 60);
    const empty = run(x, 'code');
    const b = run(x, 'code');
    usage(x, b, { kind: 'read', strategy: null, mode: null, level: null, score: null, signals_json: null, reason: null, bytes_read: 2048, tokens_est: 0 }, 70);
    usage(x, run(x, 'code', OTHER), {}, 80);
    const { items, nextCursor } = await page();
    expect(nextCursor).toBeNull();
    expect(items.map((g) => [g.stepRunId, g.level, g.createdAt, g.records.length, g.moreRecords])).toEqual([[b, 'deep', 70, 1, 0], [a, 'lean', 50, 2, 0]]);
    expect(items.some((g) => g.stepRunId === empty)).toBe(false);
    expect(items[1]?.records[0]).toEqual({
      kind: 'injected', unitId: 'shadow-1', scope: 'team', tier: 'semantic', tokensEst: 40, decisionId: null, strategy: 'bm25@1',
      mode: 'shadow', level: 'summary', score: 0.5, signals: [{ name: 'bm25', value: 0.5 }], reason: 'engine', bytesRead: null,
    });
    expect(items[1]?.records[1]).toMatchObject({ reason: 'budget', level: 'map', score: null });
    expect(items[0]?.records[0]).toMatchObject({ kind: 'read', bytesRead: 2048, signals: [], strategy: null });
  });

  it('F15 R46: level theo `memory:` của bước; `off` → null; vắng → cấu hình snapshot, snapshot không có → null', async () => {
    let x = seed();
    usage(x, run(x, 'review'));
    usage(x, run(x, 'code'));
    expect((await page()).items.map((g) => g.level)).toEqual(['deep', null]);
    x.db.close();
    x = seed(null);
    usage(x, run(x, 'code'));
    usage(x, run(x, 'plan'));
    expect((await page()).items.map((g) => g.level)).toEqual(['lean', null]);
  });

  it('INV-11: > 500 bản ghi một step run → 500 đầu theo thời gian ghi, moreRecords = phần còn lại', async () => {
    const x = seed();
    const r = run(x, 'code');
    for (let i = 0; i < SESSION_MEMORY_RECORDS_MAX + 3; i++) usage(x, r, {}, 1000 + i);
    const [g] = (await page()).items;
    expect(g?.records).toHaveLength(SESSION_MEMORY_RECORDS_MAX);
    expect(g?.records[0]?.tokensEst).toBe(40);
    expect(g?.createdAt).toBe(1000);
    expect(g?.moreRecords).toBe(3);
  });

  it('F03 R14: cursor đi hết các trang không trùng không sót; lọc stepRunId; step run của session khác → trang rỗng', async () => {
    const x = seed();
    const ids = Array.from({ length: 5 }, () => run(x, 'code'));
    for (const id of ids) usage(x, id);
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const p = await page({ limit: 2, ...(cursor ? { cursor } : {}) });
      seen.push(...p.items.map((g) => g.stepRunId));
      cursor = p.nextCursor ?? undefined;
    } while (cursor);
    expect(seen).toEqual([...ids].reverse());
    expect((await page({ stepRunId: ids[1] })).items.map((g) => g.stepRunId)).toEqual([ids[1]]);
    const foreign = run(x, 'code', OTHER);
    usage(x, foreign);
    expect((await page({ stepRunId: foreign })).items).toEqual([]);
  });

  it('dòng sai contract bị bỏ (không làm hỏng cả trang); cursor hỏng → invalid_input; không có session → not_found', async () => {
    const x = seed();
    const r = run(x, 'code');
    usage(x, r, { tier: 'bogus' });
    usage(x, r, { signals_json: '{not json' });
    usage(x, r);
    expect((await page()).items[0]?.records).toHaveLength(1);
    const err = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => (e instanceof ApiFailure ? e.error : e));
    expect(await err(page({ cursor: 'xxx' }))).toMatchObject({ code: 'invalid_input', reason: 'cursor' });
    expect(await err(page({ sessionId: '01JF0000000000000000000M99' }))).toMatchObject({ code: 'not_found' });
  });
});
