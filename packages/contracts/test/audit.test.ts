import { describe, expect, it } from 'vitest';
import {
  API_ERROR_CODES, ApiErrorSchema, AuditKeyringSchema, auditUnavailableReason, DomainEventViewSchema, EventActorSchema,
} from '../src/index.ts';

const KEY = 'ab'.repeat(32);

describe('actor và event view (F13 R2)', () => {
  it('AC-13-06: actor chỉ nhận user | agent:<role> | system | check', () => {
    for (const a of ['user', 'system', 'check', 'agent:implementer', 'agent:my-role_2']) {
      expect(EventActorSchema.safeParse(a).success).toBe(true);
    }
    for (const a of ['engine', 'agent:', 'agent:Implementer', 'User', '', 42]) {
      expect(EventActorSchema.safeParse(a).success).toBe(false);
    }
  });

  it('id event là số nguyên dương (events.id INTEGER)', () => {
    const base = { ts: 1, sessionId: null, type: 'key_rotated', actor: 'system', payload: {} };
    expect(DomainEventViewSchema.safeParse({ ...base, id: 7 }).success).toBe(true);
    expect(DomainEventViewSchema.safeParse({ ...base, id: '7' }).success).toBe(false);
    expect(DomainEventViewSchema.safeParse({ ...base, id: 0 }).success).toBe(false);
  });
});

describe('keyring audit (ADR-007)', () => {
  it('AC-13-11: nhận khoá mất (keyHex null), từ chối activeKeyId lạ, id trùng, hex sai', () => {
    const ok = { activeKeyId: 'k2', keys: [{ id: 'k1', keyHex: null }, { id: 'k2', keyHex: KEY }] };
    expect(AuditKeyringSchema.safeParse(ok).success).toBe(true);
    expect(AuditKeyringSchema.safeParse({ ...ok, activeKeyId: 'k3' }).success).toBe(false);
    expect(AuditKeyringSchema.safeParse({ activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: KEY }, { id: 'k1', keyHex: KEY }] }).success).toBe(false);
    expect(AuditKeyringSchema.safeParse({ activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: 'zz' }] }).success).toBe(false);
    expect(AuditKeyringSchema.safeParse({ activeKeyId: 'k1', keys: [] }).success).toBe(false);
  });
});

describe('lỗi API audit_unavailable (02 §13, F13 R4b)', () => {
  it('AC-13-09: audit_unavailable bắt buộc reason no_safe_storage | active_key_lost; trạng thái khoá ánh xạ sang reason', () => {
    const base = { code: 'audit_unavailable', message: 'x' };
    expect(ApiErrorSchema.safeParse({ ...base, reason: 'no_safe_storage' }).success).toBe(true);
    expect(ApiErrorSchema.safeParse({ ...base, reason: 'active_key_lost' }).success).toBe(true);
    expect(ApiErrorSchema.safeParse(base).success).toBe(false);
    expect(ApiErrorSchema.safeParse({ ...base, reason: 'api_version' }).success).toBe(false);
    expect(auditUnavailableReason('no_safe_storage')).toBe('no_safe_storage');
  });

  it('AC-13-11: active_key_lost → reason active_key_lost; ready → null', () => {
    expect(auditUnavailableReason('active_key_lost')).toBe('active_key_lost');
    expect(auditUnavailableReason('ok')).toBeNull();
    expect(API_ERROR_CODES).toContain('audit_unavailable');
  });
});
