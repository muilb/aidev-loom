// Ca đo thời gian, chạy sau và một mình (project `perf` ở vitest.config.ts, T-15-30).
import type { IndexHit, IndexQuery, IndexSet } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { createScoreStrategy } from '../src/score.ts';
import { ctx, indexes, unit } from './helpers/score.ts';

describe('score@1 — thời gian chọn (F15 R24, T-15-06)', () => {
  it('tất định; AC-15-26 (một phần: chọn < 100 ms): 1 000 mục khớp đủ tín hiệu', () => {
    const units = Array.from({ length: 1000 }, (_, i) => unit(`refresh-${String(i).padStart(4, '0')}`, { paths: ['src/**'], tags: ['refresh'], links: [`refresh-${String((i + 1) % 1000).padStart(4, '0')}`] }));
    const bm25 = Object.fromEntries(units.map((u, i) => [u.id, 1 + (i % 7)]));
    const ix = indexes(units, { bm25 });
    // Index giả tự tính kết quả; đo riêng phần chiến lược bằng index đã tính sẵn.
    const cached: IndexSet = Object.fromEntries(Object.entries(ix).map(([id, x]) => {
      const memo = new Map<string, IndexHit[]>();
      return [id, { ...x, query: (q: IndexQuery) => { const k = JSON.stringify(q); if (!memo.has(k)) memo.set(k, x.query(q)); return memo.get(k) ?? []; } }];
    }));
    const byId = new Map(units.map((u) => [u.id, u]));
    const s = createScoreStrategy((id) => byId.get(id));
    const first = s.retrieve(ctx(), cached, 10_000);
    const t0 = performance.now();
    const again = s.retrieve(ctx(), cached, 10_000);
    expect(performance.now() - t0).toBeLessThan(100);
    expect(again).toEqual(first);
    expect(first.items[0]).toMatchObject({ score: 7 });
  });
});
