import fs from 'node:fs';
import path from 'node:path';
import { ApiFailure, type AuditKeyring, createEngineClient, type PushMessage } from '@aidev/contracts';
import { AuditError } from '@aidev/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { type Engine, IDLE_SLOTS, NO_APPROVALS, registerAppHandlers, type SnapshotServices, startEngine } from '../src/index.ts';
import { flush, manualTimers, tempHome, transportPair } from './helpers.ts';

const KEY = 'ab'.repeat(32);
const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: KEY }] };
const SID = '01JF0000000000000000000000';

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

function boot(opts: Partial<Parameters<typeof startEngine>[0]> = {}) {
  const errors: unknown[] = [];
  const engine = startEngine({ aidevHome: tempHome(), keyring: RING, dbFile: ':memory:', onError: (e) => errors.push(e), ...opts });
  engines.push(engine);
  return { engine, errors };
}

function insertSession(engine: Engine): void {
  const { db } = engine.services;
  db.prepare("INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('h1', '{}', 0)").run();
  db.prepare(
    "INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, created_at, updated_at) VALUES (?, 1, 'h1', 't', '{}', 'new', 0, 0)",
  ).run(SID);
}

describe('engine-host router', () => {
  it('M0: ping qua createEngineClient ↔ router, validate hai đầu', async () => {
    const { engine } = boot();
    const pair = transportPair();
    engine.connect(pair.server);
    const client = createEngineClient(pair.client);
    await expect(client.call('ping', {})).resolves.toEqual({ pong: true, apiVersion: 1 });
  });

  it('từ chối apiVersion lạ (unsupported, reason api_version); message không có id bị bỏ', async () => {
    const { engine, errors } = boot();
    const res = await engine.dispatch({ apiVersion: 2, id: 'r1', kind: 'query', name: 'ping', input: {} });
    expect(res).toMatchObject({ apiVersion: 1, id: 'r1', ok: false, error: { code: 'unsupported', reason: 'api_version' } });
    expect(await engine.dispatch({ id: 'r2', kind: 'query', name: 'ping' })).toMatchObject({ error: { reason: 'api_version' } });
    expect(await engine.dispatch('rác')).toBeNull();
    expect(await engine.dispatch({ apiVersion: 1, id: 42 })).toBeNull();
    expect(errors).toHaveLength(2);
  });

  it('envelope sai, API lạ, sai kind, chưa cài, input sai → mã lỗi 02 §13', async () => {
    const { engine } = boot();
    const req = (name: string, input: unknown, kind = 'command') => engine.dispatch({ apiVersion: 1, id: 'r', kind, name, input });
    expect(await engine.dispatch({ apiVersion: 1, id: 'r', kind: 'query', name: 'ping', input: {}, extra: 1 })).toMatchObject({
      error: { code: 'invalid_input', reason: 'envelope' },
    });
    expect(await req('nope.call', {})).toMatchObject({ error: { code: 'not_found' } });
    expect(await req('ping', {}, 'command')).toMatchObject({ error: { code: 'invalid_input', reason: 'kind' } });
    // `session.diff` cần git (T-03-12 nối `DiffPort` khi có `git`): engine không git → chưa có handler.
    expect(await req('session.diff', { sessionId: SID }, 'query')).toMatchObject({ error: { code: 'unsupported', reason: 'not_implemented' } });
    expect(await req('ping', { a: 1 }, 'query')).toMatchObject({ error: { code: 'invalid_input', fieldErrors: { a: 'unknown' } } });
  });

  it('handler: đăng ký lạ / trùng bị chặn; ApiFailure giữ nguyên; lỗi khác → internal không lộ chi tiết; output sai → internal', async () => {
    const { engine, errors } = boot({ registrars: [] });
    const r = engine.router;
    expect(() => r.handle('nope.call' as never, () => ({}) as never)).toThrow('không có trong contract');
    registerAppHandlers(r);
    expect(() => registerAppHandlers(r)).toThrow('đã có handler');
    r.handle('settings.get', () => {
      throw new ApiFailure({ code: 'conflict', message: 'bận' });
    });
    r.handle('session.rename', () => {
      throw new Error('C:\\Users\\a\\secret.txt token=sk-ant-xyz');
    });
    r.handle('approvals.pending', () => ({ wrong: true }) as never);
    const q = (name: string, input: unknown, kind = 'query') => engine.dispatch({ apiVersion: 1, id: 'r', kind, name, input });
    expect(await q('settings.get', {})).toMatchObject({ error: { code: 'conflict', message: 'bận' } });
    const internal = await q('session.rename', { sessionId: SID, title: 'x' }, 'command');
    expect(internal).toMatchObject({ error: { code: 'internal', message: 'Lỗi nội bộ của engine' } });
    expect(JSON.stringify(internal)).not.toContain('sk-ant');
    expect(await q('approvals.pending', {})).toMatchObject({ error: { code: 'internal', reason: 'output_contract' } });
    expect(errors).toHaveLength(2);
  });

  it('NFR-03: push gộp ≤ 10 đợt/giây mỗi kết nối, không mất event, đúng thứ tự', async () => {
    const timers = manualTimers();
    const { engine } = boot({ timers });
    const pair = transportPair();
    const at: number[] = [];
    engine.connect({ ...pair.server, send: (m) => (at.push(timers.now()), pair.server.send(m)) });
    for (let i = 0; i < 300; i++) {
      engine.router.publish('approvals', [{ type: 'approvals', pending: i }]);
      timers.advance(10);
    }
    timers.advance(200);
    await flush();
    const pushes = (pair.sentToClient as PushMessage[]).filter((p) => p.topic === 'approvals');
    // mọi cửa sổ 1 giây chứa tối đa 10 đợt flush: đợt thứ i và i+10 cách nhau ≥ 1000 ms
    const flushes = [...new Set(at)];
    for (let i = 0; i + 10 < flushes.length; i++) expect((flushes[i + 10] ?? 0) - (flushes[i] ?? 0)).toBeGreaterThanOrEqual(1000);
    expect(pushes.length).toBeLessThanOrEqual(31);
    expect(pushes.length).toBeGreaterThanOrEqual(29);
    // event đầu là trạng thái ban đầu khi kết nối (pending 0), sau đó đủ 300 event theo thứ tự
    expect(pushes.flatMap((p) => p.events).map((e) => (e as { pending: number }).pending)).toEqual([0, ...Array(300).keys()]);
  });

  it('F16 R6, R7 (AC-01-11): kết nối mới nhận ngay slots + approvals hiện tại trong đợt flush đầu, rồi chỉ khi đổi', async () => {
    const timers = manualTimers();
    // Không bật scheduler (registrar mặc định) để kiểm riêng cơ chế push ban đầu; nguồn scheduler: runtime.test.ts.
    const { engine, errors } = boot({ timers, registrars: [registerAppHandlers] });
    const pair = transportPair();
    engine.connect(pair.server);
    timers.advance(0);
    await flush();
    expect(pair.sentToClient).toEqual([
      { apiVersion: 1, kind: 'push', topic: 'slots', events: [{ type: 'slots', running: 0, maxParallel: 2, queued: 0, providers: [] }] },
      { apiVersion: 1, kind: 'push', topic: 'approvals', events: [{ type: 'approvals', pending: 0 }] },
    ]);
    timers.advance(1000);
    expect(pair.sentToClient).toHaveLength(2);
    // nguồn trạng thái của scheduler (services.slots) được dùng khi có; snapshot sai schema / ném lỗi → mặc định + onError
    const slots = { type: 'slots' as const, running: 1, maxParallel: 3, queued: 2, providers: [] };
    const services = engine.services as typeof engine.services & SnapshotServices;
    services.slots = { snapshot: () => slots };
    services.approvals = { snapshot: () => ({ type: 'approvals', pending: -1 }) };
    const second = transportPair();
    engine.connect(second.server);
    timers.advance(0);
    await flush();
    expect((second.sentToClient as PushMessage[]).map((p) => p.events[0])).toEqual([slots, NO_APPROVALS]);
    services.slots = { snapshot: () => { throw new Error('scheduler chưa sẵn sàng'); } };
    const third = transportPair();
    engine.connect(third.server);
    timers.advance(0);
    expect((third.sentToClient as PushMessage[]).map((p) => p.events[0])).toEqual([IDLE_SLOTS, NO_APPROVALS]);
    expect(errors.map((e) => (e as Error).message)).toEqual([expect.stringMatching(/approvals sai schema/), 'scheduler chưa sẵn sàng', expect.stringMatching(/approvals sai schema/)]);
  });

  it('topic: sessions / slots / approvals luôn đẩy; session:<id> chỉ khi đã subscribe; event sai schema bị bỏ', async () => {
    const timers = manualTimers();
    const { engine, errors } = boot({ timers });
    const pair = transportPair();
    engine.connect(pair.server);
    const client = createEngineClient(pair.client);
    const topic = `session:${SID}` as const;
    const ev = { type: 'session' as const, session: undefined as never };
    engine.router.publish(topic, [ev]);
    expect(errors).toHaveLength(1);
    const got: unknown[] = [];
    const off = client.subscribe('approvals', (e) => got.push(...e));
    engine.router.publish('approvals', [{ type: 'approvals', pending: 1 }]);
    timers.advance(100);
    await flush();
    expect(got).toEqual([{ type: 'approvals', pending: 0 }, { type: 'approvals', pending: 1 }]);
    off();
    const res = await engine.dispatch({ apiVersion: 1, id: 's', kind: 'subscribe', topic: 'slots' });
    expect(res).toEqual({ apiVersion: 1, id: 's', ok: true, output: null });
  });

  it('INV-03: event đã commit của session → push session:<id> sau commit; rollback → không push gì', async () => {
    const timers = manualTimers();
    // Session giả (snapshot rỗng): không bật scheduler / runner — test chỉ kiểm push sau commit.
    const { engine } = boot({ timers, registrars: [registerAppHandlers] });
    insertSession(engine);
    const pair = transportPair();
    engine.connect(pair.server);
    const client = createEngineClient(pair.client);
    const got: unknown[] = [];
    client.subscribe(`session:${SID}`, (e) => got.push(...e));
    await flush();
    const { db, events } = engine.services;
    expect(() =>
      events.transact((emit) => {
        db.prepare("UPDATE sessions SET state = 'queued' WHERE id = ?").run(SID);
        emit({ type: 'session_state', actor: 'system', sessionId: SID, payload: { to: 'queued' } });
        throw new Error('lỗi giữa chừng');
      }),
    ).toThrow();
    events.transact((emit) => {
      db.prepare("UPDATE sessions SET state = 'queued' WHERE id = ?").run(SID);
      emit({ type: 'session_state', actor: 'system', sessionId: SID, payload: { to: 'queued' } });
    });
    timers.advance(100);
    await flush();
    expect(got).toEqual([{ type: 'event', event: { id: 1, ts: expect.any(Number), sessionId: SID, type: 'session_state', actor: 'system', payload: { to: 'queued' } } }]);
  });

  it('AC-13-09: không có khoá → engine chạy nhưng không ghi event, không có tệp khoá rõ; có khoá → neo khi đóng', () => {
    const home = tempHome();
    const { engine } = boot({ aidevHome: home, keyring: null, dbFile: undefined });
    expect(engine.audit()).toBe('no_safe_storage');
    expect(() => engine.services.events.transact((emit) => emit({ type: 'settings_changed', actor: 'user' }))).toThrow(AuditError);
    engine.close();
    expect(fs.readdirSync(home).sort()).toEqual(['aidev.db', 'engine.lock', 'logs'].filter((f) => fs.existsSync(path.join(home, f))));
    expect(fs.existsSync(path.join(home, 'audit-keys.json'))).toBe(false);

    const home2 = tempHome();
    const second = boot({ aidevHome: home2, dbFile: undefined }).engine;
    second.services.events.transact((emit) => emit({ type: 'settings_changed', actor: 'user', payload: { keys: ['ui'] } }));
    second.close();
    const anchors = fs.readFileSync(path.join(home2, 'logs', 'audit-anchors.log'), 'utf8');
    expect(anchors).toMatch(/^\{"id":1,"hash":"[0-9a-f]{64}","ts":\d+\}\n$/);
    for (const f of [path.join(home2, 'aidev.db'), path.join(home2, 'logs', 'audit-anchors.log')]) {
      expect(fs.readFileSync(f).includes(KEY)).toBe(false);
    }
  });
});
