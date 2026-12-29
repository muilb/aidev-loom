// Dữ liệu giả cho dòng Memory (F03 R14): bản ghi `memory_usage` đúng schema contracts và handler `session.memoryUsage`
// theo hợp đồng (mới nhất trước, lọc `stepRunId`, trang theo step run). Không phải engine thật (T-03-26).
import type { ApiOutput, ApiParsedInput, Id, MemoryUsageRecord, SessionMemoryUsageGroup } from '@aidev/contracts';

type Injected = Extract<MemoryUsageRecord, { kind: 'injected' }>;

export function fakeInjected(unitId: string, over: Partial<Injected> = {}): MemoryUsageRecord {
  return {
    kind: 'injected',
    unitId,
    scope: 'team',
    tier: 'semantic',
    tokensEst: 400,
    decisionId: null,
    strategy: 'score@1',
    mode: 'active',
    level: 'summary',
    score: 4.5,
    signals: [{ name: 'path', value: 1 }],
    reason: 'engine',
    bytesRead: null,
    ...over,
  } as MemoryUsageRecord;
}

export function fakeRead(unitId: string, bytesRead = 2048): MemoryUsageRecord {
  return { kind: 'read', unitId, scope: 'team', tier: 'semantic', tokensEst: 512, decisionId: null, strategy: null, mode: null, level: null, score: null, signals: [], reason: null, bytesRead };
}

/** AC-03-13: 2 mục engine + 1 mục Jev được chèn, agent tự đọc thêm 1 mục. */
export function fakeMemoryGroup(stepRunId: Id, records?: MemoryUsageRecord[]): SessionMemoryUsageGroup {
  return {
    stepRunId,
    level: 'standard',
    createdAt: Date.UTC(2026, 11, 1, 9, 0, 0),
    records: records ?? [
      fakeInjected('auth-moc', { level: 'map', tokensEst: 120, score: null }),
      fakeInjected('auth-token-refresh', { tokensEst: 600, score: 4.8 }),
      fakeInjected('retry-policy', { reason: 'jev', tokensEst: 480, score: 3.1, decisionId: 'd-1' }),
      fakeRead('session-cookie'),
    ],
    moreRecords: 0,
  };
}

export interface MemoryUsageHandlerHost {
  handle(name: 'session.memoryUsage', fn: (input: ApiParsedInput<'session.memoryUsage'>) => ApiOutput<'session.memoryUsage'>): void;
}

/** `store`: nhóm của mỗi session, mới nhất trước. */
export function registerFakeMemoryUsage(engine: MemoryUsageHandlerHost, store: Map<Id, SessionMemoryUsageGroup[]>): void {
  engine.handle('session.memoryUsage', ({ sessionId, stepRunId, cursor, limit }) => {
    const all = (store.get(sessionId) ?? []).filter((g) => stepRunId === undefined || g.stepRunId === stepRunId);
    const start = cursor === undefined ? 0 : Number(cursor.slice(2));
    const end = start + limit;
    return { items: all.slice(start, end), nextCursor: end < all.length ? `m:${end}` : null };
  });
}
