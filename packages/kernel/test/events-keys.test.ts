import type { AuditKeyring } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AuditError, auditApiError, auditUnavailable, createEventLog, type EventLog, readEventRows, rotationProof, toKeyring,
  verifyEvents,
} from '../src/events/index.ts';
import { openTestDb, type TestDb } from './helpers/sqlite-db.ts';

const K1 = '11'.repeat(32);
const K2 = '22'.repeat(32);
const K3 = '33'.repeat(32);

let db: TestDb;
afterEach(() => db?.close());

function open(keyring: AuditKeyring | null): EventLog {
  db = openTestDb();
  return createEventLog({ db, keyring });
}

function write(log: EventLog, n: number): void {
  for (let i = 0; i < n; i++) log.transact((emit) => emit({ type: 'project_registered', actor: 'user', payload: { i } }));
}

function codeOf(fn: () => unknown): string | null {
  try {
    fn();
  } catch (e) {
    return e instanceof AuditError ? [e.code, e.reason].filter(Boolean).join(':') : 'other';
  }
  return null;
}

const count = () => db.prepare('SELECT COUNT(*) AS n FROM events').get<{ n: number }>()?.n;
const dump = () => JSON.stringify(db.prepare('SELECT * FROM events').all());

describe('kernel/events — khoá audit (ADR-007, F13 R4b)', () => {
  it('AC-13-09: không có keyring (safeStorage không khả dụng) → unavailable, không ghi được event nào', () => {
    const log = open(null);
    expect(log.status()).toEqual({ state: 'no_safe_storage', chainKeyId: null });
    expect(codeOf(() => write(log, 1))).toBe('audit_unavailable:no_safe_storage');
    expect(count()).toBe(0);
    // keyring rời đi (main báo mất safeStorage) → cũng ngừng ghi
    expect(log.setKeyring({ activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: K1 }] })).toBe('ok');
    write(log, 1);
    expect(log.setKeyring(null)).toBe('no_safe_storage');
    expect(codeOf(() => write(log, 1))).toBe('audit_unavailable:no_safe_storage');
    expect(count()).toBe(1);
  });

  it('AC-13-09: khoá không bao giờ nằm trong event, lỗi hay thông điệp; keyring sai định dạng bị từ chối', () => {
    const log = open({ activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: K1 }] });
    write(log, 3);
    expect(dump()).not.toContain(K1);
    const bad = { activeKeyId: 'k9', keys: [{ id: 'k1', keyHex: K2 }] };
    let msg = '';
    try {
      log.setKeyring(bad);
    } catch (e) {
      msg = (e as AuditError).message;
      expect((e as AuditError).code).toBe('audit_key_invalid');
    }
    expect(msg).not.toContain(K2);
    expect(log.status().state).toBe('ok');
  });

  it('AC-13-10: xoay khoá giữa 2 đoạn → key_rotated ký khoá cũ, proof khoá mới; verify ok qua cả hai khoá', () => {
    const log = open({ activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: K1 }] });
    write(log, 3);
    const ring2: AuditKeyring = { activeKeyId: 'k2', keys: [{ id: 'k1', keyHex: K1 }, { id: 'k2', keyHex: K2 }] };
    expect(log.setKeyring(ring2)).toBe('ok');
    expect(log.status().chainKeyId).toBe('k2');
    write(log, 2);
    const rows = readEventRows(db, 0);
    const rot = rows[3] ?? rows[0];
    if (!rot) throw new Error('thiếu dòng');
    expect(rot).toMatchObject({ type: 'key_rotated', keyId: 'k1', actor: 'user', sessionId: null });
    const p = (JSON.parse(rot.payloadJson) as Record<string, unknown>);
    expect(p).toMatchObject({ fromKeyId: 'k1', toKeyId: 'k2' });
    expect(p['proof']).toBe(rotationProof(Buffer.from(K2, 'hex'), 'k1', 'k2', rows[2]?.hash ?? ''));
    expect(rows.slice(4).every((r) => r.keyId === 'k2')).toBe(true);
    expect(verifyEvents(db, toKeyring(ring2))).toMatchObject({ status: 'ok', count: 6, macUnverified: 0, keysSeen: ['k1', 'k2'] });
    // gửi lại cùng keyring → không xoay lần nữa
    log.setKeyring(ring2);
    expect(count()).toBe(6);
    // verify theo chuỗi, không theo activeKeyId: thiếu khoá mới → proof không kiểm được
    expect(verifyEvents(db, toKeyring({ activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: K1 }] }))).toMatchObject({
      status: 'broken', brokenAt: 4, reason: 'rotation_invalid',
    });
  });

  it('AC-13-11: khoá đang dùng mất → ngừng ghi; chưa xác nhận thì không key_reset; xác nhận → key_reset, verify ok kèm macUnverified', () => {
    const log = open({ activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: K1 }] });
    write(log, 4);
    const lost: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: null }] };
    expect(log.setKeyring(lost)).toBe('active_key_lost');
    expect(codeOf(() => write(log, 1))).toBe('audit_unavailable:active_key_lost');
    // main đã thêm khoá mới nhưng người dùng chưa bấm "Tạo khoá mới" → vẫn ngừng
    const fresh: AuditKeyring = { activeKeyId: 'k2', keys: [{ id: 'k1', keyHex: null }, { id: 'k2', keyHex: K2 }] };
    expect(log.setKeyring(fresh)).toBe('active_key_lost');
    expect(count()).toBe(4);
    expect(log.setKeyring(fresh, { confirmReset: 'decrypt_failed' })).toBe('ok');
    write(log, 2);
    const rows = readEventRows(db, 0);
    expect(rows[4]).toMatchObject({ type: 'key_reset', keyId: 'k2' });
    expect((JSON.parse(rows[4]?.payloadJson ?? 'null') as Record<string, unknown>)).toEqual({ lostKeyId: 'k1', toKeyId: 'k2', reason: 'decrypt_failed' });
    expect(verifyEvents(db, toKeyring(fresh))).toMatchObject({ status: 'ok', count: 7, macUnverified: 4 });
    // key_reset không hợp lệ nếu khoá cũ thật ra vẫn còn
    const both = { activeKeyId: 'k2', keys: [{ id: 'k1', keyHex: K1 }, { id: 'k2', keyHex: K2 }] };
    expect(verifyEvents(db, toKeyring(both))).toMatchObject({ status: 'broken', brokenAt: 5, reason: 'rotation_invalid' });
  });

  it('AC-13-11: chuỗi rỗng dùng activeKeyId; khoá active mất mà chưa có event → chờ khoá mới, không ghi key_reset', () => {
    const log = open({ activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: null }] });
    expect(log.status()).toEqual({ state: 'active_key_lost', chainKeyId: 'k1' });
    expect(log.setKeyring({ activeKeyId: 'k3', keys: [{ id: 'k1', keyHex: null }, { id: 'k3', keyHex: K3 }] }, { confirmReset: 'x' })).toBe('ok');
    write(log, 1);
    expect(readEventRows(db, 0).map((r) => [r.type, r.keyId])).toEqual([['project_registered', 'k3']]);
  });

  it('AC-12-42: lý do tự do ghi vào key_reset.reason đã bỏ khoảng trắng đầu cuối; chỉ khoảng trắng → chưa xác nhận', () => {
    const log = open({ activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: K1 }] });
    write(log, 1);
    const fresh: AuditKeyring = { activeKeyId: 'k2', keys: [{ id: 'k1', keyHex: null }, { id: 'k2', keyHex: K2 }] };
    expect(log.setKeyring(fresh, { confirmReset: ' \t ' })).toBe('active_key_lost');
    expect(count()).toBe(1);
    expect(log.setKeyring(fresh, { confirmReset: '  Máy cũ hỏng ổ, mất khoá.\n' })).toBe('ok');
    const reset = readEventRows(db, 0)[1];
    expect(reset).toMatchObject({ type: 'key_reset', keyId: 'k2' });
    expect(JSON.parse(reset?.payloadJson ?? 'null')).toEqual({ lostKeyId: 'k1', toKeyId: 'k2', reason: 'Máy cũ hỏng ổ, mất khoá.' });
    expect(verifyEvents(db, toKeyring(fresh))).toMatchObject({ status: 'ok', count: 2, macUnverified: 1 });
  });

  it('INV-12: khoá lẫn trong lý do tạo khoá mới bị che trước khi ghi; chuỗi vẫn kiểm được', () => {
    const log = open({ activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: K1 }] });
    write(log, 1);
    const fresh: AuditKeyring = { activeKeyId: 'k2', keys: [{ id: 'k1', keyHex: null }, { id: 'k2', keyHex: K2 }] };
    // Khoá giả dựng lúc chạy để secret-scan không báo nhầm.
    expect(log.setKeyring(fresh, { confirmReset: `mất máy, token ghp_${'a1B2'.repeat(9)}` })).toBe('ok');
    expect(JSON.parse(readEventRows(db, 0)[1]?.payloadJson ?? 'null')).toMatchObject({ reason: 'mất máy, token [REDACTED]' });
    expect(verifyEvents(db, toKeyring(fresh))).toMatchObject({ status: 'ok', count: 2 });
  });

  it('AC-13-15: chưa có event, xoay khoá → không lỗi; key_rotated là event đầu tiên (hash_prev = 0…0); verify ok', () => {
    const log = open({ activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: K1 }] });
    const ring2: AuditKeyring = { activeKeyId: 'k2', keys: [{ id: 'k1', keyHex: K1 }, { id: 'k2', keyHex: K2 }] };
    expect(log.setKeyring(ring2)).toBe('ok');
    expect(log.status().chainKeyId).toBe('k2');
    const [rot, ...rest] = readEventRows(db, 0);
    expect(rest).toEqual([]);
    expect(rot).toMatchObject({ id: 1, type: 'key_rotated', keyId: 'k1', actor: 'user', sessionId: null, hashPrev: '0'.repeat(64) });
    const p = JSON.parse(rot?.payloadJson ?? 'null') as Record<string, unknown>;
    expect(p).toEqual({ fromKeyId: 'k1', toKeyId: 'k2', proof: rotationProof(Buffer.from(K2, 'hex'), 'k1', 'k2', '0'.repeat(64)) });
    expect(verifyEvents(db, toKeyring(ring2))).toMatchObject({ status: 'ok', count: 1, keysSeen: ['k1'] });
    write(log, 2);
    expect(readEventRows(db, 0).slice(1).every((r) => r.keyId === 'k2')).toBe(true);
    expect(verifyEvents(db, toKeyring(ring2))).toMatchObject({ status: 'ok', count: 3, macUnverified: 0, keysSeen: ['k1', 'k2'] });
    // gửi lại cùng keyring → không xoay lần nữa
    log.setKeyring(ring2);
    expect(count()).toBe(3);
  });

  it('AC-13-15: chuỗi rỗng mà chưa từng có keyring (safeStorage vừa khả dụng) → không có gì để xoay, không ghi event', () => {
    const log = open(null);
    expect(log.setKeyring({ activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: K1 }] })).toBe('ok');
    expect(count()).toBe(0);
  });

  it('verify: khoá lạ và MAC sai bị phát hiện; keyring khác khoá của chuỗi → không ký bằng khoá lạ', () => {
    const log = open({ activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: K1 }] });
    write(log, 2);
    expect(verifyEvents(db, toKeyring({ activeKeyId: 'k2', keys: [{ id: 'k2', keyHex: K2 }] }))).toMatchObject({ reason: 'unknown_key' });
    expect(verifyEvents(db, toKeyring({ activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: K2 }] }))).toMatchObject({ reason: 'mac_mismatch' });
    // keyring mới không chứa khoá của chuỗi → coi như mất khoá, không ký bằng khoá khác
    const rogue = createEventLog({ db, keyring: { activeKeyId: 'k2', keys: [{ id: 'k2', keyHex: K2 }] } });
    expect(rogue.status()).toEqual({ state: 'active_key_lost', chainKeyId: 'k1' });
    const ring = toKeyring({ activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: K1 }, { id: 'k2', keyHex: K2 }] });
    expect(verifyEvents(db, ring)).toMatchObject({ status: 'ok', count: 2 });
  });

  it('AC-13-09 / AC-13-11: assertWritable từ chối sớm; auditApiError đổi sang lỗi API audit_unavailable kèm reason', () => {
    const log = open(null);
    expect(codeOf(() => log.assertWritable())).toBe('audit_unavailable:no_safe_storage');
    let caught: unknown;
    try {
      log.assertWritable();
    } catch (e) {
      caught = e;
    }
    expect(auditApiError(caught)).toEqual({ code: 'audit_unavailable', message: expect.any(String), reason: 'no_safe_storage' });
    log.setKeyring({ activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: K1 }] });
    expect(() => log.assertWritable()).not.toThrow();
    write(log, 1);
    log.setKeyring({ activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: null }] });
    expect(codeOf(() => log.assertWritable())).toBe('audit_unavailable:active_key_lost');
    expect(auditApiError(auditUnavailable('active_key_lost'))).toMatchObject({ code: 'audit_unavailable', reason: 'active_key_lost' });
    // lỗi khác (lập trình) không thành audit_unavailable
    expect(auditApiError(new AuditError('payload_too_large', 'x'))).toBeNull();
    expect(auditApiError(new Error('x'))).toBeNull();
  });
});
