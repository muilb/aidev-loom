// T-09-04: hết hạn approval (F09 R6) qua engine thật: hẹn giờ theo `expiresAt` (đồng hồ + hẹn giờ giả), quét lúc khởi
// động sau `recover()`, huỷ session bỏ hẹn giờ, đóng engine dọn hẹn giờ, quét có `limit`. Hết hạn → approval `expired`,
// session `failed: approval_expired` resumable, resume chạy lại bước approval (approval mới `pending`).
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AuditKeyring } from '@aidev/contracts';
import { startApprovalExpiry, type ExpiryTimers } from '@aidev/service-review';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Engine, startEngine, WORKFLOWS_DIR } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const HOUR = 3_600_000;
const WORKFLOW = `schema: aidev/workflow@1
id: expiring
title: Hết hạn
steps:
  - id: approve
    uses: approval
    with:
      title: "Duyệt kế hoạch"
      show: [plan]
      expires_in: 2h
`;

/** Hẹn giờ giả: giữ hàm chờ, test tự bắn. */
function fakeTimers() {
  const pending = new Map<number, { fn: () => void; ms: number }>();
  let n = 0;
  const timers: ExpiryTimers = {
    setTimeout: (fn, ms) => (pending.set(++n, { fn, ms }), n),
    clearTimeout: (h) => void pending.delete(h as number),
  };
  const fire = () => {
    const [entry] = [...pending];
    if (!entry) throw new Error('không có hẹn giờ');
    pending.delete(entry[0]);
    entry[1].fn();
  };
  return { timers, pending, fire, delays: () => [...pending.values()].map((t) => t.ms) };
}

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

function workflowsDir(): string {
  const dir = path.join(tempHome('aidev resources '), WORKFLOWS_DIR);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'expiring.yaml'), WORKFLOW);
  return dir;
}

function boot(o: { home?: string; dir?: string; clock: { t: number }; dbFile?: string }) {
  const fake = fakeTimers();
  const engine = startEngine({
    aidevHome: o.home ?? tempHome(), keyring: RING, dbFile: o.dbFile ?? ':memory:', workflowsDir: o.dir ?? workflowsDir(),
    now: () => o.clock.t, expiryTimers: fake.timers,
  });
  engines.push(engine);
  let seq = 0;
  const call = async (kind: 'query' | 'command', name: string, input: unknown) =>
    (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as {
      ok: boolean; output?: Record<string, unknown>; error?: { code: string; reason?: string };
    };
  const db = engine.services.db;
  const approvals = (sessionId: string) =>
    db.prepare('SELECT id, state FROM approvals WHERE session_id = ? ORDER BY id').all<{ id: string; state: string }>(sessionId);
  const waitState = (sessionId: string, state: object) =>
    vi.waitFor(async () => expect(await call('query', 'session.get', { sessionId })).toMatchObject({ ok: true, output: state }), { timeout: 10_000, interval: 20 });
  const create = async () => {
    const r = await call('command', 'session.create', { workflowId: 'expiring', request: 'thử hết hạn' });
    expect(r).toMatchObject({ ok: true });
    const id = (r.output as { session: { id: string } }).session.id;
    await waitState(id, { state: 'waiting', waitingFor: 'approval' });
    return id;
  };
  return { engine, fake, call, approvals, waitState, create, db };
}

describe('service-review: hết hạn approval (T-09-04, F09 R6)', () => {
  it('R6: hẹn giờ theo expiresAt → approval expired, session failed: approval_expired resumable; resume chạy lại bước approval', async () => {
    const clock = { t: 1_800_000_000_000 };
    const { fake, call, approvals, waitState, create, db } = boot({ clock });
    const id = await create();
    expect(fake.delays()).toEqual([2 * HOUR]);
    const [first] = approvals(id);
    // Chưa tới hạn: bắn sớm (đồng hồ chưa qua) không hết hạn gì, hẹn lại phần còn lại.
    clock.t += HOUR;
    fake.fire();
    expect(approvals(id)).toEqual([{ id: first?.id, state: 'pending' }]);
    expect(fake.delays()).toEqual([HOUR]);
    clock.t += HOUR;
    fake.fire();
    await waitState(id, { state: 'failed', stateReason: 'approval_expired', resumable: true });
    expect(approvals(id)).toEqual([{ id: first?.id, state: 'expired' }]);
    expect(fake.pending.size).toBe(0);
    const sr = db.prepare(`SELECT state, output_json AS o FROM step_runs WHERE session_id = ? AND step_id = 'approve'`).all<{ state: string }>(id);
    expect(sr.map((r) => r.state)).toEqual(['failed']);
    const ev = db.prepare(`SELECT actor, payload_json AS p FROM events WHERE session_id = ? AND type = 'session_state' ORDER BY id DESC LIMIT 1`).get<{ actor: string; p: string }>(id);
    expect(ev?.actor).toBe('system');
    expect(JSON.parse(ev?.p ?? '{}')).toMatchObject({ to: 'failed' });
    // Quyết định sau khi hết hạn → conflict.
    expect(await call('command', 'approval.decide', { approvalId: first?.id, decision: 'approve' })).toMatchObject({ ok: false, error: { code: 'conflict' } });
    // Resumable từ bước approval: step run mới, approval mới `pending`, hẹn giờ mới theo hạn mới.
    expect(await call('command', 'session.resume', { sessionId: id })).toMatchObject({ ok: true });
    await waitState(id, { state: 'waiting', waitingFor: 'approval' });
    const list = approvals(id);
    expect(list.map((a) => a.state)).toEqual(['expired', 'pending']);
    expect(fake.delays()).toEqual([2 * HOUR]);
    expect(await call('command', 'approval.decide', { approvalId: list[1]?.id, decision: 'approve' })).toMatchObject({ ok: true });
    await waitState(id, { state: 'succeeded' });
    expect(fake.pending.size).toBe(0);
  });

  it('R6: huỷ session đang chờ → bỏ hẹn giờ, approval `cancelled` và không hết hạn sau đó', async () => {
    const clock = { t: 1_800_000_000_000 };
    const { engine, fake, call, approvals, waitState, create } = boot({ clock });
    const id = await create();
    expect(fake.pending.size).toBe(1);
    expect(await call('command', 'session.cancel', { sessionId: id })).toMatchObject({ ok: true });
    await waitState(id, { state: 'cancelled' });
    expect(fake.pending.size).toBe(0);
    clock.t += 3 * HOUR;
    const sweep = startApprovalExpiry(engine.services, { timers: fakeTimers().timers });
    expect(sweep.sweep()).toBe(0);
    sweep.close();
    expect(approvals(id).map((a) => a.state)).toEqual(['cancelled']);
  });

  it('R6: quá hạn khi engine tắt → quét lúc khởi động (sau recover) đánh dấu hết hạn; đóng engine dọn hẹn giờ', async () => {
    const clock = { t: 1_800_000_000_000 };
    const home = tempHome();
    const dir = workflowsDir();
    const a = boot({ clock, home, dir, dbFile: path.join(home, 'aidev.db') });
    const id = await a.create();
    expect(a.fake.pending.size).toBe(1);
    a.engine.close();
    expect(a.fake.pending.size).toBe(0);
    clock.t += 3 * HOUR;
    const b = boot({ clock, home, dir, dbFile: path.join(home, 'aidev.db') });
    expect(b.approvals(id).map((x) => x.state)).toEqual(['expired']);
    await b.waitState(id, { state: 'failed', stateReason: 'approval_expired', resumable: true });
    expect(b.fake.pending.size).toBe(0);
  });

  it('R6: quét có limit — mỗi lần tối đa limit bản ghi, còn nữa thì hẹn quét tiếp ngay', async () => {
    const clock = { t: 1_800_000_000_000 };
    const { engine, approvals, create, waitState } = boot({ clock });
    const ids = [await create(), await create(), await create()];
    clock.t += 3 * HOUR;
    const fake = fakeTimers();
    const errors: unknown[] = [];
    const expiry = startApprovalExpiry(engine.services, { timers: fake.timers, limit: 2, onError: (e) => errors.push(e) });
    expect(expiry.sweep()).toBe(2);
    expect(fake.delays()).toEqual([0]);
    fake.fire();
    expect(fake.pending.size).toBe(0);
    for (const id of ids) {
      expect(approvals(id).map((x) => x.state)).toEqual(['expired']);
      await waitState(id, { state: 'failed', stateReason: 'approval_expired' });
    }
    expect(errors).toEqual([]);
    expiry.close();
  });
});
