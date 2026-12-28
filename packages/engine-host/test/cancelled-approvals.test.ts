// Huỷ / lưu trữ session đang chờ người → approval của nó `cancelled` cùng transaction (F09 R9, 02 §2.2, INV-03): không còn
// trong "Cần bạn", badge giảm, quyết định muộn bị từ chối, hết hạn không đụng. DB cũ còn thẻ treo của session đã kết thúc
// → dọn lúc engine khởi động (chạy lại vẫn đúng), session còn chạy tiếp được giữ nguyên.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AuditKeyring, PushMessage } from '@aidev/contracts';
import { startApprovalExpiry } from '@aidev/service-review';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Engine, startEngine, WORKFLOWS_DIR } from '../src/index.ts';
import { tempHome, transportPair } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const HOUR = 3_600_000;
const GATE = `schema: aidev/workflow@1
id: gate
title: Duyệt
steps:
  - id: approve
    uses: approval
    with: { title: "Duyệt thay đổi", show: [diff], expires_in: 2h }
`;
const ASK = `schema: aidev/workflow@1
id: ask
title: Hỏi
steps:
  - id: ask
    uses: input
    with: { question: "Phạm vi?", schema: { scope: { type: enum, values: [smoke, full] } } }
`;

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

function workflowsDir(): string {
  const dir = path.join(tempHome('aidev resources '), WORKFLOWS_DIR);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'gate.yaml'), GATE);
  fs.writeFileSync(path.join(dir, 'ask.yaml'), ASK);
  return dir;
}

function boot(o: { home?: string; dir?: string } = {}) {
  const home = o.home ?? tempHome();
  const dir = o.dir ?? workflowsDir();
  const clock = { t: 1_800_000_000_000 };
  const errors: unknown[] = [];
  const engine = startEngine({
    aidevHome: home, keyring: RING, dbFile: path.join(home, 'aidev.db'), workflowsDir: dir, now: () => clock.t,
    expiryTimers: { setTimeout: () => 1, clearTimeout: () => {} }, onError: (e) => errors.push(e),
  });
  engines.push(engine);
  const db = engine.services.db;
  let seq = 0;
  const call = async (kind: 'query' | 'command', name: string, input: unknown) =>
    (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as {
      ok: boolean; output?: Record<string, unknown>; error?: { code: string; reason?: string };
    };
  const waiting = async (workflowId = 'gate') => {
    const r = await call('command', 'session.create', { workflowId, request: 'thử huỷ' });
    expect(r).toMatchObject({ ok: true });
    const id = (r.output as { session: { id: string } }).session.id;
    await vi.waitFor(async () => expect(await call('query', 'session.get', { sessionId: id })).toMatchObject({ output: { state: 'waiting' } }), { timeout: 10_000, interval: 20 });
    const approvalId = db.prepare('SELECT id FROM approvals WHERE session_id = ?').get<{ id: string }>(id)?.id ?? '';
    return { id, approvalId };
  };
  const session = (id: string) => db.prepare('SELECT state, archived FROM sessions WHERE id = ?').get<{ state: string; archived: number }>(id);
  const approval = (id: string) => db.prepare('SELECT state FROM approvals WHERE id = ?').get<{ state: string }>(id)?.state;
  const pendingIds = async () => ((await call('query', 'approvals.pending', {})).output?.['items'] as { id: string }[]).map((x) => x.id);
  const eventCount = () => db.prepare('SELECT COUNT(*) AS n FROM events').get<{ n: number }>()?.n;
  return { engine, home, dir, clock, db, call, waiting, session, approval, pendingIds, eventCount, errors };
}

describe('approval của session bị huỷ khi đang chờ (F09 R9, INV-03)', () => {
  it.each([
    ['session.cancel', 'gate', {}],
    ['session.cancel', 'ask', {}],
    ['session.archive', 'gate', { archived: true }],
  ] as const)('F09 R9, INV-03: %s khi chờ ở "%s" → approval cancelled cùng commit, "Cần bạn" trống, topic approvals về đúng số', async (command, workflowId, extra) => {
    const x = boot();
    const pair = transportPair();
    x.engine.connect(pair.server);
    const pushed = () => (pair.sentToClient as PushMessage[]).filter((p) => p.topic === 'approvals').flatMap((p) => p.events as { pending: number }[]).map((e) => e.pending);
    const other = await x.waiting();
    const mine = await x.waiting(workflowId);
    await vi.waitFor(() => expect(pushed().at(-1)).toBe(2), { timeout: 5_000, interval: 20 });
    // Listener chạy ngay sau commit của `session_state → cancelled`: lúc đó approval đã phải đóng.
    const atCommit: (string | undefined)[] = [];
    x.engine.services.bus.subscribe((evs) => {
      if (evs.some((e) => e.type === 'session_state' && e.sessionId === mine.id)) atCommit.push(x.approval(mine.approvalId));
    });
    expect(await x.call('command', command, { sessionId: mine.id, ...extra })).toMatchObject({ ok: true });
    expect(x.session(mine.id)).toEqual({ state: 'cancelled', archived: command === 'session.archive' ? 1 : 0 });
    expect(atCommit).toEqual(['cancelled']);
    expect(await x.call('query', 'approval.get', { approvalId: mine.approvalId })).toMatchObject({ ok: true, output: { state: 'cancelled' } });
    // Approval của session khác không bị đụng.
    expect(await x.pendingIds()).toEqual([other.approvalId]);
    await vi.waitFor(() => expect(pushed().at(-1)).toBe(1), { timeout: 5_000, interval: 20 });
    // Không có event quyết định giả (F09 R8): dấu vết là `session_state` của người dùng.
    expect(x.db.prepare(`SELECT COUNT(*) AS n FROM events WHERE type = 'approval_decided'`).get()).toEqual({ n: 0 });
    expect(x.errors).toEqual([]);
  });

  it('F09 R6, R9: sau khi huỷ, quyết định / câu trả lời muộn → conflict; quét hết hạn không đụng approval đã đóng', async () => {
    const x = boot();
    const gate = await x.waiting();
    const ask = await x.waiting('ask');
    for (const s of [gate, ask]) expect(await x.call('command', 'session.cancel', { sessionId: s.id })).toMatchObject({ ok: true });
    expect(await x.call('command', 'approval.decide', { approvalId: gate.approvalId, decision: 'approve' })).toMatchObject({ ok: false, error: { code: 'conflict', reason: 'decided' } });
    expect(await x.call('command', 'input.submit', { approvalId: ask.approvalId, values: { scope: 'smoke' } })).toMatchObject({ ok: false, error: { code: 'conflict', reason: 'decided' } });
    x.clock.t += 3 * HOUR;
    const expiry = startApprovalExpiry(x.engine.services, { timers: { setTimeout: () => 1, clearTimeout: () => {} } });
    expect(expiry.sweep()).toBe(0);
    expiry.close();
    expect([x.approval(gate.approvalId), x.approval(ask.approvalId)]).toEqual(['cancelled', 'cancelled']);
    expect(x.session(gate.id)?.state).toBe('cancelled');
  });

  it('F09 R9: lệnh huỷ chỉ đóng approval của chính session đó, không dọn hộ thẻ treo của session khác', async () => {
    const x = boot();
    const stray = await x.waiting();
    const mine = await x.waiting();
    x.db.prepare(`UPDATE sessions SET state = 'cancelled', waiting_for = NULL WHERE id = ?`).run(stray.id);
    expect(await x.call('command', 'session.cancel', { sessionId: mine.id })).toMatchObject({ ok: true });
    expect([x.approval(mine.approvalId), x.approval(stray.approvalId)]).toEqual(['cancelled', 'pending']);
  });

  it('INV-03: đóng approval lỗi → cả lệnh huỷ rollback, session vẫn waiting và thẻ vẫn trả lời được', async () => {
    const x = boot();
    const s = await x.waiting();
    x.db.prepare(`CREATE TRIGGER no_close BEFORE UPDATE ON approvals WHEN NEW.state = 'cancelled' BEGIN SELECT RAISE(ABORT, 'thử lỗi ghi'); END`).run();
    const before = x.eventCount();
    expect(await x.call('command', 'session.cancel', { sessionId: s.id })).toMatchObject({ ok: false });
    expect(x.session(s.id)?.state).toBe('waiting');
    expect(x.approval(s.approvalId)).toBe('pending');
    expect(x.eventCount()).toBe(before);
    x.db.prepare('DROP TRIGGER no_close').run();
    expect(await x.call('command', 'approval.decide', { approvalId: s.approvalId, decision: 'approve' })).toMatchObject({ ok: true });
  });

  it('F09 R9: DB cũ còn approval treo → khởi động engine dọn thẻ của session đã kết thúc, giữ thẻ session còn sống; mở lại lần nữa không đổi gì', async () => {
    const a = boot();
    const ended = { cancelled: await a.waiting(), succeeded: await a.waiting(), failed: await a.waiting() };
    const live = { waiting: await a.waiting(), resumable: await a.waiting(), paused: await a.waiting() };
    const decided = await a.waiting();
    // Dữ liệu như bản engine cũ để lại: state session đổi, approval vẫn `pending`.
    const put = (id: string, state: string, resumable = 0) => a.db.prepare(`UPDATE sessions SET state = ?, resumable = ?, waiting_for = NULL WHERE id = ?`).run(state, resumable, id);
    put(ended.cancelled.id, 'cancelled');
    put(ended.succeeded.id, 'succeeded');
    put(ended.failed.id, 'failed');
    put(live.resumable.id, 'failed', 1);
    put(live.paused.id, 'paused', 1);
    put(decided.id, 'cancelled');
    a.db.prepare(`UPDATE approvals SET state = 'decided', decision = 'approve' WHERE id = ?`).run(decided.approvalId);
    a.engine.close();
    let events: number | undefined;
    for (const round of [1, 2]) {
      const b = boot({ home: a.home, dir: a.dir });
      const states = (g: Record<string, { approvalId: string }>) => Object.values(g).map((s) => b.approval(s.approvalId));
      expect(states(ended), `lần ${round}`).toEqual(['cancelled', 'cancelled', 'cancelled']);
      expect(states(live), `lần ${round}`).toEqual(['pending', 'pending', 'pending']);
      expect(b.approval(decided.approvalId)).toBe('decided');
      expect((await b.pendingIds()).sort()).toEqual(Object.values(live).map((s) => s.approvalId).sort());
      // Dọn không ghi event nào: số event giữ nguyên giữa hai lần mở.
      events ??= b.eventCount();
      expect(b.eventCount()).toBe(events);
      expect(b.errors).toEqual([]);
      b.engine.close();
    }
  });
});
