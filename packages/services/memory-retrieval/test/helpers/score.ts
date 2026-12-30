// Index giả trả đúng tín hiệu của index thật, dùng chung cho `score.test.ts` và `score.perf.test.ts`.
import type { IndexHit, IndexQuery, IndexSet, MemoryIndex, MemoryUnit, RetrievalContext } from '@aidev/contracts';

export const unit = (id: string, o: Partial<MemoryUnit> = {}): MemoryUnit => ({
  id, tier: 'semantic', scope: 'team', kind: 'pitfall', title: id, summary: `tóm tắt ${id}`, paths: [], tags: [], links: [], status: 'active',
  provenance: { source: 'team', version: 'v1' }, ...o,
});

export interface Fake {
  /** unitId → điểm BM25 khi câu hỏi có chữ `key`. */
  bm25?: Record<string, number>;
  /** unitId → file khớp. */
  files?: Record<string, string[]>;
}
const globRe = (g: string) => new RegExp(`^${g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '§').replace(/\*/g, '[^/]*').replace(/§/g, '.*')}$`);

export function indexes(units: readonly MemoryUnit[], fake: Fake = {}, calls: IndexQuery[] = []): IndexSet {
  const mk = (id: string, q: (x: IndexQuery) => IndexHit[]): MemoryIndex => ({ id, build: async () => {}, query: (x) => (calls.push({ ...x }), q(x)) });
  return {
    fts: mk('fts', ({ text = '' }) => [
      ...Object.entries(fake.bm25 ?? {}).filter(([id]) => text.toLowerCase().includes(id.split('-')[0] ?? '\u0000')).map(([unitId, raw]) => ({ unitId, signal: 'fts', raw })),
      ...units.filter((u) => u.tier !== 'episodic' && u.tags.some((t) => text.toLowerCase().includes(t.toLowerCase()))).map((u) => ({ unitId: u.id, signal: 'tags', raw: 1 })),
    ]),
    paths: mk('paths', ({ paths = [] }) => units.filter((u) => u.paths.some((g) => paths.some((f) => (u.tier === 'episodic' ? g === f : globRe(g).test(f))))).map((u) => ({ unitId: u.id, signal: 'paths', raw: 1 }))),
    links: mk('links', ({ unitIds = [] }) => {
      const ids = new Set(unitIds);
      const out = units.filter((u) => units.some((s) => ids.has(s.id) && s.links.includes(u.id)));
      const back = units.filter((u) => u.links.some((l) => ids.has(l)));
      return [...out.map((u) => ({ unitId: u.id, signal: 'link', raw: 1 })), ...back.map((u) => ({ unitId: u.id, signal: 'backlink', raw: 1 }))];
    }),
  };
}
export const lookup = (units: readonly MemoryUnit[]) => (id: string) => units.find((u) => u.id === id);
export const ctx = (o: Partial<RetrievalContext> = {}): RetrievalContext => ({
  projectId: 'p', request: 'Sửa lỗi refresh token', sessionTitle: 'Sửa lỗi refresh', stepId: 'implement', role: 'implementer', workflowId: 'implement',
  diffFiles: ['src/auth/token.ts'], requestFiles: [], findings: [], level: 'standard', ...o,
});
