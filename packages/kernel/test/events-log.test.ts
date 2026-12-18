import type { AuditKeyring, DomainEventView } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type AuditAnchor, AuditError, canonical, createEventBus, createEventLog, type EventLog, readEventRows, toKeyring,
  verifyEvents,
} from '../src/events/index.ts';
import { openTestDb, tamper, type TestDb } from './helpers/sqlite-db.ts';

const K1 = '11'.repeat(32);
const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: K1 }] };
const SID = '01JF0000000000000000000000';

let db: TestDb;
afterEach(() => db?.close());

function setup(opts: { anchors?: AuditAnchor[]; keyring?: AuditKeyring | null } = {}) {
  db = openTestDb();
  db.prepare('INSERT INTO sessions (id, state) VALUES (?, ?)').run(SID, 'new');
  const bus = createEventBus();
  const published: DomainEventView[][] = [];
  bus.subscribe((evs) => published.push([...evs]));
  let t = 1000;
  const log = createEventLog({
    db, keyring: opts.keyring === undefined ? RING : opts.keyring, bus, now: () => t++,
    anchor: (a) => opts.anchors?.push(a),
  });
  return { log, published };
}

const stateOf = () => db.prepare('SELECT state FROM sessions WHERE id = ?').get<{ state: string }>(SID)?.state;
const countEvents = () => db.prepare('SELECT COUNT(*) AS n FROM events').get<{ n: number }>()?.n;

function moveTo(log: EventLog, state: string): DomainEventView {
  return log.transact((emit) => {
    db.prepare('UPDATE sessions SET state = ? WHERE id = ?').run(state, SID);
    return emit({ type: 'session_state', actor: 'system', sessionId: SID, payload: { to: state } });
  });
}

describe('kernel/events — transaction + outbox', () => {
  it('INV-03: state và event cùng commit; bus chỉ nhận event sau commit', () => {
    const { log, published } = setup();
    const seenInside: number[] = [];
    const ev = log.transact((emit) => {
      db.prepare('UPDATE sessions SET state = ? WHERE id = ?').run('queued', SID);
      const e = emit({ type: 'session_state', actor: 'system', sessionId: SID, payload: { to: 'queued' } });
      seenInside.push(published.length);
      return e;
    });
    expect(seenInside).toEqual([0]);
    expect(stateOf()).toBe('queued');
    expect(published).toEqual([[ev]]);
    expect(ev).toMatchObject({ id: 1, sessionId: SID, type: 'session_state', actor: 'system', payload: { to: 'queued' } });
  });

  it('AC-13-07: lỗi giữa chừng → state và event cùng rollback, không phát gì (INV-03)', () => {
    const { log, published } = setup();
    expect(() =>
      log.transact((emit) => {
        db.prepare('UPDATE sessions SET state = ? WHERE id = ?').run('queued', SID);
        emit({ type: 'session_state', actor: 'system', sessionId: SID, payload: { to: 'queued' } });
        throw new Error('giả lập lỗi');
      }),
    ).toThrow('giả lập lỗi');
    expect(stateOf()).toBe('new');
    expect(countEvents()).toBe(0);
    expect(published).toEqual([]);
    // chuỗi vẫn liền sau rollback
    moveTo(log, 'queued');
    expect(readEventRows(db, 0)[0]).toMatchObject({ id: 1, hashPrev: '0'.repeat(64) });
  });

  it('INV-03: transact lồng → savepoint; nhánh trong lỗi không lọt ra bus, nhánh ngoài commit một lô', () => {
    const { log, published } = setup();
    log.transact((emit) => {
      emit({ type: 'session_created', actor: 'user', sessionId: SID, payload: {} });
      expect(() =>
        log.transact((inner) => {
          inner({ type: 'step_started', actor: 'system', sessionId: SID, payload: {} });
          throw new Error('trong');
        }),
      ).toThrow('trong');
      log.transact((inner) => inner({ type: 'step_finished', actor: 'agent:implementer', sessionId: SID, payload: {} }));
      expect(published).toEqual([]);
    });
    expect(published).toHaveLength(1);
    expect(published[0]?.map((e) => [e.id, e.type])).toEqual([[1, 'session_created'], [2, 'step_finished']]);
    expect(verifyEvents(db, toKeyring(RING))).toMatchObject({ status: 'ok', count: 2 });
  });

  it('AC-13-06: payload > 8 KB bị từ chối, không ghi gì; payload 8 KB vừa đủ thì ghi', () => {
    const { log } = setup();
    const big = { text: 'x'.repeat(8 * 1024) };
    const err = (() => {
      try {
        log.transact((emit) => emit({ type: 'agent_turn', actor: 'agent:implementer', sessionId: SID, payload: big }));
      } catch (e) {
        return e as AuditError;
      }
      return null;
    })();
    expect(err).toBeInstanceOf(AuditError);
    expect(err?.code).toBe('payload_too_large');
    expect(err?.message).not.toContain('xxxx');
    expect(countEvents()).toBe(0);
    const fit = { t: 'x'.repeat(8 * 1024 - canonical({ t: '' }).length) };
    log.transact((emit) => emit({ type: 'agent_turn', actor: 'agent:implementer', sessionId: SID, payload: fit }));
    expect(countEvents()).toBe(1);
  });

  it('F13 R1/R2: từ chối loại event ngoài danh sách, actor sai, payload không phải object, emit ngoài transact', () => {
    const { log } = setup();
    const bad = [
      { type: 'session_deleted', actor: 'user', payload: {} },
      { type: 'session_state', actor: 'engine', payload: {} },
      { type: 'session_state', actor: 'user', payload: [1] },
      { type: 'session_state', actor: 'user', payload: { n: 1n } },
      { type: 'session_state', actor: 'user', sessionId: 5, payload: {} },
      { type: 'key_rotated', actor: 'user', payload: {} },
    ];
    for (const e of bad) {
      expect(() => log.transact((emit) => emit(e as never))).toThrow(AuditError);
    }
    let leaked: ((e: never) => unknown) | undefined;
    log.transact((emit) => void (leaked = emit as never));
    expect(() => leaked?.({ type: 'session_state', actor: 'user' } as never)).toThrow('transact');
    expect(countEvents()).toBe(0);
  });

  it('chuỗi hash + HMAC: payload chuẩn hoá, hash_prev nối tiếp, verify ok; sửa payload → hash_mismatch', () => {
    const { log } = setup();
    log.transact((emit) => emit({ type: 'project_registered', actor: 'user', payload: { b: 1, a: { d: 2, c: 3 } } }));
    moveTo(log, 'queued');
    const rows = readEventRows(db, 0);
    expect(rows[0]?.payloadJson).toBe('{"a":{"c":3,"d":2},"b":1}');
    expect(rows[1]?.hashPrev).toBe(rows[0]?.hash);
    expect(rows.every((r) => r.keyId === 'k1' && /^[0-9a-f]{64}$/.test(r.mac))).toBe(true);
    expect(verifyEvents(db, toKeyring(RING))).toMatchObject({ status: 'ok', count: 2, macUnverified: 0 });
    tamper(db, 'UPDATE events SET payload_json = ? WHERE id = 1', '{"a":0}');
    expect(verifyEvents(db, toKeyring(RING))).toMatchObject({ status: 'broken', brokenAt: 1, reason: 'hash_mismatch' });
  });

  it('F13 R3: neo mỗi 100 event và khi close; verify phát hiện cắt đuôi nhờ neo', () => {
    const anchors: AuditAnchor[] = [];
    const { log } = setup({ anchors });
    for (let i = 0; i < 105; i++) {
      log.transact((emit) => emit({ type: 'agent_turn', actor: 'agent:implementer', sessionId: SID, payload: { i } }));
    }
    expect(anchors.map((a) => a.id)).toEqual([100]);
    log.close();
    log.close();
    expect(anchors.map((a) => a.id)).toEqual([100, 105]);
    const rows = readEventRows(db, 0);
    expect(anchors[1]?.hash).toBe(rows[104]?.hash);
    expect(verifyEvents(db, toKeyring(RING), anchors)).toMatchObject({ status: 'ok', count: 105 });
    expect(verifyEvents(db, toKeyring(RING), [...anchors, { id: 110, hash: 'ab' }])).toMatchObject({ status: 'truncated', lastId: 105 });
    expect(verifyEvents(db, toKeyring(RING), [{ id: 100, hash: 'ab' }])).toMatchObject({ status: 'broken', reason: 'anchor_mismatch' });
  });

  it('F13 R4 (T-13-02): EventLog.verifier dựng bằng keyring trong lõi, giữ keyring lúc gọi; không có khoá → audit_unavailable', () => {
    const anchors: AuditAnchor[] = [];
    const { log } = setup({ anchors });
    for (let i = 0; i < 105; i++) moveTo(log, i % 2 ? 'queued' : 'running');
    log.close();
    const run = (v: ReturnType<EventLog['verifier']>) => {
      for (let after = 0, page = readEventRows(db, 0); page.length > 0 && v.push(page); page = readEventRows(db, after)) {
        after = page.at(-1)?.id ?? after;
      }
      return v.finish();
    };
    const v = log.verifier(anchors);
    log.setKeyring(null);
    expect(run(v)).toMatchObject({ status: 'ok', count: 105, macUnverified: 0 });
    expect(() => log.verifier(anchors)).toThrow(expect.objectContaining({ code: 'audit_unavailable', reason: 'no_safe_storage' }));
    log.setKeyring(RING);
    expect(run(log.verifier([...anchors, { id: 110, hash: 'ab' }]))).toMatchObject({ status: 'truncated', lastId: 105, anchorId: 110 });
    tamper(db, 'UPDATE events SET payload_json = ? WHERE id = 3', '{"to":"x"}');
    expect(run(log.verifier(anchors))).toMatchObject({ status: 'broken', brokenAt: 3, reason: 'hash_mismatch' });
  });

  it('F13 R1 (T-13-02): EventInput gõ payload theo DomainEventPayloads', () => {
    const { log } = setup();
    const b = (tokens: number) => ({ tokens, turns: 10, minutes: null });
    expect(() => log.transact((emit) => {
      emit({ type: 'budget_changed', actor: 'user', sessionId: SID, payload: { from: b(1), to: b(2), reason: 'ask' } });
      // @ts-expect-error trường sai của loại đã khai → lỗi lúc biên dịch (lõi không kiểm lúc chạy, plan F13 §1)
      emit({ type: 'budget_changed', actor: 'user', sessionId: SID, payload: { from: 1, to: 2 } });
      // @ts-expect-error loại không có trong danh sách đóng
      expect(() => emit({ type: 'not_an_event', actor: 'user' })).toThrow(AuditError);
      emit({ type: 'project_registered', actor: 'user', payload: { anything: true } }); // loại chưa khai: object tuỳ ý
      throw new Error('rollback');
    })).toThrow('rollback');
    expect(countEvents()).toBe(0);
  });

  it('bus: listener ném lỗi không chặn listener khác; huỷ đăng ký được; sink neo lỗi không làm hỏng commit', () => {
    const errors: unknown[] = [];
    const bus = createEventBus((e) => errors.push(e));
    const got: number[] = [];
    bus.subscribe(() => {
      throw new Error('listener hỏng');
    });
    const off = bus.subscribe((evs) => got.push(...evs.map((e) => e.id)));
    db = openTestDb();
    const log = createEventLog({ db, keyring: RING, bus, onError: (e) => errors.push(e), anchor: () => {
      throw new Error('ghi neo lỗi');
    } });
    log.transact((emit) => emit({ type: 'project_registered', actor: 'user', payload: {} }));
    off();
    log.transact((emit) => emit({ type: 'project_removed', actor: 'user', payload: {} }));
    bus.publish([]);
    log.close();
    expect(got).toEqual([1]);
    expect(errors.map((e) => (e as Error).message)).toEqual(['listener hỏng', 'listener hỏng', 'ghi neo lỗi']);
    expect(countEvents()).toBe(2);
  });
});
