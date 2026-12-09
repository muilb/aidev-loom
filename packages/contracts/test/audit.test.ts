import { describe, expect, it } from 'vitest';
import { AuditKeyringSchema, DomainEventViewSchema, EventActorSchema } from '../src/index.ts';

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
