// `session.memoryUsage` (F03 R14, AC-03-13 phần contract): bản ghi `memory_usage` theo step run cho dòng Memory mỗi lượt
// agent; Owner chốt thêm query 2026-12-17 (`memory.usage` chỉ có số tổng theo project).
import { describe, expect, it } from 'vitest';
import {
  ENGINE_QUERIES,
  SESSION_MEMORY_RECORDS_MAX,
  SESSION_MEMORY_USAGE_PAGE_MAX,
  SessionMemoryUsageGroupSchema,
  SessionMemoryUsageInputSchema,
  apiKind,
} from '../src/index.ts';

const ID = '01J0000000000000000000ABCD';
const injected = {
  kind: 'injected',
  unitId: 'auth-moc',
  scope: 'team',
  tier: 'semantic',
  strategy: 'navigate@1',
  mode: 'active',
  level: 'summary',
  score: 0.82,
  signals: [{ name: 'moc', value: 1 }],
  reason: 'engine',
  tokensEst: 120,
  bytesRead: null,
  decisionId: null,
};
const read = { ...injected, kind: 'read', strategy: null, mode: null, level: null, score: null, signals: [], reason: null, bytesRead: 512 };
const group = { stepRunId: ID, level: 'standard', createdAt: 1_765_000_000_000, records: [injected, read], moreRecords: 0 };

describe('T-03-25 contracts `session.memoryUsage` (F03 R14)', () => {
  it('là query; input chỉ sessionId (+ stepRunId, cursor, limit ≤ 50, mặc định 20)', () => {
    expect(apiKind('session.memoryUsage')).toBe('query');
    expect(SessionMemoryUsageInputSchema.parse({ sessionId: ID }).limit).toBe(20);
    expect(SessionMemoryUsageInputSchema.safeParse({ sessionId: ID, limit: SESSION_MEMORY_USAGE_PAGE_MAX + 1 }).success).toBe(false);
    expect(SessionMemoryUsageInputSchema.safeParse({ sessionId: ID, projectId: ID }).success).toBe(false);
  });

  it('AC-03-13 (contract): mục engine, Jev, shadow, cắt vì trần và mục agent tự đọc giữ nguyên bản ghi F15', () => {
    const records = [injected, { ...injected, unitId: 'b', reason: 'jev' }, { ...injected, unitId: 'c', mode: 'shadow' }, { ...injected, unitId: 'd', reason: 'budget' }, read];
    const out = SessionMemoryUsageGroupSchema.parse({ ...group, records });
    expect(out.records.map((r) => r.kind)).toEqual(['injected', 'injected', 'injected', 'injected', 'read']);
    expect(SessionMemoryUsageGroupSchema.safeParse({ ...group, level: null }).success).toBe(true);
    expect(SessionMemoryUsageGroupSchema.safeParse({ ...group, level: 'huge' }).success).toBe(false);
  });

  it('INV-11: ≤ 500 bản ghi mỗi step run, phần dư đếm ở moreRecords; trang ≤ 50 step run', () => {
    const many = Array.from({ length: SESSION_MEMORY_RECORDS_MAX + 1 }, () => injected);
    expect(SessionMemoryUsageGroupSchema.safeParse({ ...group, records: many }).success).toBe(false);
    expect(SessionMemoryUsageGroupSchema.safeParse({ ...group, records: many.slice(1), moreRecords: 7 }).success).toBe(true);
    const page = ENGINE_QUERIES['session.memoryUsage'].output;
    expect(page.safeParse({ items: [group], nextCursor: null }).success).toBe(true);
    expect(page.safeParse({ items: Array.from({ length: SESSION_MEMORY_USAGE_PAGE_MAX + 1 }, () => group), nextCursor: null }).success).toBe(false);
  });
});
