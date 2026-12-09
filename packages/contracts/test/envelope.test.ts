import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  API_VERSION,
  ApiFailure,
  ApiRequestSchema,
  ApiResponseSchema,
  ClientMessageSchema,
  IdSchema,
  MAX_PAGE_LIMIT,
  PushMessageSchema,
  TopicSchema,
  apiError,
  hasForeignApiVersion,
  limitSchema,
  pageSchema,
  zodFieldErrors,
} from '../src/index.ts';

const SID = '01JBZ8Q3W5V6X7Y8Z9A0B1C2D3';

describe('envelope (01 §4, 02 §11, §13)', () => {
  it('request hợp lệ; key lạ → lỗi (strict)', () => {
    const req = { apiVersion: API_VERSION, id: 'r1', kind: 'query', name: 'session.get', input: { sessionId: SID } };
    expect(ApiRequestSchema.parse(req)).toEqual(req);
    expect(ApiRequestSchema.safeParse({ ...req, extra: 1 }).success).toBe(false);
    expect(ApiRequestSchema.safeParse({ ...req, kind: 'push' }).success).toBe(false);
    expect(ApiRequestSchema.safeParse({ ...req, name: 'Session get' }).success).toBe(false);
  });

  it('apiVersion lạ bị nhận ra', () => {
    expect(hasForeignApiVersion({ apiVersion: 1 })).toBe(false);
    expect(hasForeignApiVersion({ apiVersion: 2 })).toBe(true);
    expect(hasForeignApiVersion({})).toBe(true);
    expect(hasForeignApiVersion(null)).toBe(true);
    expect(ApiRequestSchema.safeParse({ apiVersion: 2, id: 'r', kind: 'query', name: 'ping', input: {} }).success).toBe(false);
  });

  it('response ok / lỗi; mã lỗi thuộc §13', () => {
    expect(ApiResponseSchema.safeParse({ apiVersion: 1, id: 'r', ok: true, output: { a: 1 } }).success).toBe(true);
    const err = apiError('conflict', 'không cho phép', { reason: 'state' });
    expect(ApiResponseSchema.safeParse({ apiVersion: 1, id: 'r', ok: false, error: err }).success).toBe(true);
    expect(ApiResponseSchema.safeParse({ apiVersion: 1, id: 'r', ok: false, error: { code: 'trust_required', message: '' } }).success).toBe(false);
    expect(new ApiFailure(err).error.code).toBe('conflict');
  });

  it('topic: sessions | slots | approvals | session:<ulid>', () => {
    for (const t of ['sessions', 'slots', 'approvals', `session:${SID}`]) expect(TopicSchema.safeParse(t).success).toBe(true);
    for (const t of ['session:', 'session:abc', 'other', `session:${SID}x`]) expect(TopicSchema.safeParse(t).success).toBe(false);
  });

  it('subscribe / unsubscribe là client message; push có ít nhất một event', () => {
    expect(ClientMessageSchema.safeParse({ apiVersion: 1, id: 's1', kind: 'subscribe', topic: `session:${SID}` }).success).toBe(true);
    expect(PushMessageSchema.safeParse({ apiVersion: 1, kind: 'push', topic: 'slots', events: [] }).success).toBe(false);
    expect(PushMessageSchema.safeParse({ apiVersion: 1, kind: 'push', topic: 'slots', events: [{}] }).success).toBe(true);
  });

  it('zodFieldErrors: key lạ → "unknown", trường sai → mã zod', () => {
    const s = z.strictObject({ a: z.string(), b: z.strictObject({ c: z.number() }) });
    const r = s.safeParse({ a: 1, b: { c: 1, d: 2 }, e: 3 });
    expect(r.success).toBe(false);
    if (!r.success) expect(zodFieldErrors(r.error)).toEqual({ a: 'invalid_type', 'b.d': 'unknown', e: 'unknown' });
  });
});

describe('ID, cursor, phân trang', () => {
  it('ULID', () => {
    expect(IdSchema.safeParse(SID).success).toBe(true);
    expect(IdSchema.safeParse(SID.toLowerCase()).success).toBe(false);
    expect(IdSchema.safeParse('01JBZ8Q3W5V6X7Y8Z9A0B1C2DU').success).toBe(false); // U không thuộc Crockford
  });

  it('INV-11: limit không bao giờ vượt 500', () => {
    expect(MAX_PAGE_LIMIT).toBe(500);
    const l = limitSchema();
    expect(l.parse(undefined)).toBe(50);
    expect(l.parse(500)).toBe(500);
    expect(l.safeParse(501).success).toBe(false);
    expect(l.safeParse(0).success).toBe(false);
    expect(l.safeParse(1.5).success).toBe(false);
    expect(() => limitSchema(501)).toThrow(/INV-11/);
    expect(() => limitSchema(10, 20)).toThrow();
    expect(limitSchema(200, 100).safeParse(201).success).toBe(false);
  });

  it('INV-11: một trang không chứa quá max mục', () => {
    const p = pageSchema(z.number(), 3);
    expect(p.safeParse({ items: [1, 2, 3], nextCursor: null }).success).toBe(true);
    expect(p.safeParse({ items: [1, 2, 3, 4], nextCursor: 'c' }).success).toBe(false);
    expect(pageSchema(z.number()).safeParse({ items: Array.from({ length: 501 }, () => 0), nextCursor: null }).success).toBe(false);
  });
});
