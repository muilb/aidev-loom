// Phần đọc của index memory (F15 R9; T-15-05): ba index `fts`, `paths`, `links` trên một tập version cố định. Mọi điểm chỉ tính từ các
// version đó: project khác hay version khác trong cùng bảng không làm đổi kết quả (R10).
import type { IndexHit, IndexQuery, IndexSet, MemoryUnit } from '@aidev/contracts';
import type { MemoryIndexDb } from './index-store.ts';
import { fileIndex } from './glob.ts';
import { countIn, foldText, likePattern, matchExpr, searchTerms } from './search-text.ts';

/** Tín hiệu của các index: `fts` điểm BM25, `tags` số tag có trong câu hỏi, `paths` số file khớp, `link` / `backlink` số unit nối tới. */
export const INDEX_SIGNALS = { fts: 'fts', tags: 'tags', paths: 'paths', link: 'link', backlink: 'backlink' } as const;
/** Số kết quả mỗi tín hiệu khi câu hỏi không nêu, và tối đa. */
export const INDEX_LIMITS = { default: 1000, max: 5000 } as const;
/** Ký tự của câu hỏi được đọc. */
const QUERY_CHARS = 20_000;
/** Số mục mỗi từ khoá ngắn lấy từ `LIKE`. */
const LIKE_ROWS = 500;
/** Hằng số BM25 thường dùng. */
const BM25 = { k1: 1.2, b: 0.75 } as const;

interface Row {
  source: string; version: string; id: string; tier: MemoryUnit['tier']; scope: MemoryUnit['scope']; kind: string; path: string | null; title: string; summary: string;
  status: MemoryUnit['status']; tags: string; paths: string; provenance: string; verify: string | null;
}
interface Doc { id: string; text: string }
interface Meta {
  units: Map<string, MemoryUnit>;
  /** Link đi và link tới của từng unit. */
  out: Map<string, string[]>;
  back: Map<string, string[]>;
}

const IN_VIEW = 'u.project_id = ? AND (u.source, u.version) IN (SELECT key, value FROM json_each(?))';
const TEXT = "(f.title || char(10) || f.summary || char(10) || f.tags || char(10) || f.body)";

const toUnit = (r: Row, links: string[]): MemoryUnit => {
  const { sources } = JSON.parse(r.provenance) as { sources?: MemoryUnit['provenance']['sources'] };
  return {
    id: r.id, tier: r.tier, scope: r.scope, kind: r.kind, title: r.title, summary: r.summary, paths: JSON.parse(r.paths) as string[], tags: JSON.parse(r.tags) as string[],
    links, status: r.status, ...(r.verify === null ? {} : { needsVerify: { reason: r.verify } }),
    provenance: { source: r.source, version: r.version, ...(r.path === null ? {} : { path: r.path }), ...(sources ? { sources } : {}) },
  };
};

/** Điểm cao trước, bằng điểm thì theo `id`: cùng câu hỏi luôn cùng thứ tự. */
function ranked(scores: ReadonlyMap<string, number>, signal: string, limit: number | undefined): IndexHit[] {
  const n = Math.min(Math.max(1, Math.trunc(limit ?? INDEX_LIMITS.default) || 1), INDEX_LIMITS.max);
  return [...scores].map(([unitId, raw]) => ({ unitId, signal, raw })).sort((a, b) => b.raw - a.raw || (a.unitId < b.unitId ? -1 : 1)).slice(0, n);
}

const bump = (m: Map<string, number>, id: string, by = 1): void => void m.set(id, (m.get(id) ?? 0) + by);
const push = (m: Map<string, string[]>, key: string, v: string): void => void (m.get(key)?.push(v) ?? m.set(key, [v]));

/** BM25 trên các mục có ít nhất một từ khoá; `total` là số mục của cả tập version. Không dùng `bm25()` của FTS5 vì nó đếm trên cả bảng. */
function bm25(docs: readonly Doc[], terms: readonly { term: string; whole: boolean }[], total: number): Map<string, number> {
  const mean = docs.reduce((n, d) => n + d.text.length, 0) / docs.length;
  const scores = new Map<string, number>();
  for (const { term, whole } of terms) {
    const hits = docs.map((d) => ({ d, tf: countIn(d.text, term, whole) })).filter((h) => h.tf > 0);
    const idf = Math.log(1 + (total - hits.length + 0.5) / (hits.length + 0.5));
    for (const { d, tf } of hits) bump(scores, d.id, (idf * tf * (BM25.k1 + 1)) / (tf + BM25.k1 * (1 - BM25.b + (BM25.b * d.text.length) / mean)));
  }
  return scores;
}

/** Bộ đọc trên `versions` (nguồn → version). `versions` có thể đổi sau khi tạo; gọi `reset` khi đổi. */
export function createIndexReader(db: MemoryIndexDb, projectId: string, versions: ReadonlyMap<string, string>) {
  const scope = (): string => JSON.stringify(Object.fromEntries(versions));
  let meta: Meta | null = null;
  /** Đọc một lần cho mỗi tập version: `id` không trùng giữa các nguồn (`ca-nhan:…`, `episode:…`). */
  const load = (): Meta => {
    if (meta) return meta;
    const m: Meta = { units: new Map(), out: new Map(), back: new Map() };
    const links = db.prepare(`SELECT u.from_id AS a, u.to_id AS b FROM memory_links u WHERE ${IN_VIEW} ORDER BY u.rowid`);
    for (const { a, b } of links.all<{ a: string; b: string }>(projectId, scope())) {
      push(m.out, a, b);
      push(m.back, b, a);
    }
    const rows = db.prepare(`SELECT u.source, u.version, u.id, u.tier, u.scope, u.kind, u.path, u.title, u.summary, u.status, u.tags_json AS tags, u.paths_json AS paths,
      u.provenance_json AS provenance, u.verify_reason AS verify FROM memory_units u WHERE ${IN_VIEW}`);
    for (const r of rows.all<Row>(projectId, scope())) m.units.set(r.id, toUnit(r, m.out.get(r.id) ?? []));
    return (meta = m);
  };

  let texts: Map<string, string> | null = null;
  /** Mục có ít nhất một từ khoá: FTS cho từ dài, `LIKE` cho từ ngắn. Chữ đọc một lần cho mỗi tập version. */
  const find = (long: readonly string[], short: readonly string[]): Doc[] => {
    const ids = new Set<string>();
    const add = (rows: { id: string }[]): void => rows.forEach((r) => ids.add(r.id));
    // `CROSS JOIN` giữ thứ tự: hỏi FTS một lần rồi mới lọc theo version.
    if (long.length > 0) add(db.prepare(`SELECT u.id FROM memory_fts f CROSS JOIN memory_units u ON u.rowid = f.rowid WHERE memory_fts MATCH ? AND ${IN_VIEW}`).all(matchExpr(long), projectId, scope()));
    const like = db.prepare(`SELECT u.id FROM memory_units u CROSS JOIN memory_fts f ON f.rowid = u.rowid WHERE ${IN_VIEW} AND ${TEXT} LIKE ? ESCAPE '\\' ORDER BY u.id LIMIT ${LIKE_ROWS}`);
    for (const t of short) add(like.all(projectId, scope(), likePattern(t)));
    if (ids.size === 0) return [];
    texts ??= new Map(db.prepare(`SELECT u.id, ${TEXT} AS text FROM memory_units u CROSS JOIN memory_fts f ON f.rowid = u.rowid WHERE ${IN_VIEW}`).all<Doc>(projectId, scope()).map((d) => [d.id, d.text]));
    return [...ids].map((id) => ({ id, text: texts?.get(id) ?? '' }));
  };

  const queries: Record<'fts' | 'paths' | 'links', (q: IndexQuery) => IndexHit[]> = {
    fts({ text = '', limit }) {
      const asked = foldText(text.slice(0, QUERY_CHARS));
      const { long, short } = searchTerms(asked);
      const docs = find(long, short);
      const { units } = load();
      const scores = docs.length === 0 ? new Map<string, number>() : bm25(docs, [...long.map((term) => ({ term, whole: false })), ...short.map((term) => ({ term, whole: true }))], units.size);
      const [seen, tags] = [new Map<string, boolean>(), new Map<string, number>()];
      // Tag của episode là dấu hiệu do engine gắn (R24), không phải chủ đề.
      for (const u of units.values()) if (u.tier !== 'episodic') for (const t of new Set(u.tags)) {
        if (!seen.has(t)) seen.set(t, countIn(asked, foldText(t).trim(), true) > 0);
        if (seen.get(t)) bump(tags, u.id);
      }
      return [...ranked(scores, INDEX_SIGNALS.fts, limit), ...ranked(tags, INDEX_SIGNALS.tags, limit)];
    },
    paths({ paths = [], limit }) {
      const [counts, globs, index] = [new Map<string, number>(), new Map<string, string[]>(), fileIndex(paths)];
      const filesOf = (glob: string): string[] => {
        const hit = globs.get(glob) ?? index.files(glob);
        globs.set(glob, hit);
        return hit;
      };
      const exact = new Set(paths);
      for (const u of load().units.values()) {
        // `paths` của episode là tên file thật, có thể chứa `*`, `?`.
        const found = u.tier === 'episodic' ? new Set(u.paths.filter((p) => exact.has(p))) : new Set(u.paths.flatMap(filesOf));
        if (found.size > 0) counts.set(u.id, found.size);
      }
      return ranked(counts, INDEX_SIGNALS.paths, limit);
    },
    links({ unitIds = [], limit }) {
      const { out, back } = load();
      const count = (edges: ReadonlyMap<string, string[]>): Map<string, number> => {
        const m = new Map<string, number>();
        for (const id of new Set(unitIds)) for (const to of edges.get(id) ?? []) bump(m, to);
        return m;
      };
      return [...ranked(count(out), INDEX_SIGNALS.link, limit), ...ranked(count(back), INDEX_SIGNALS.backlink, limit)];
    },
  };
  return { queries, unit: (id: string) => load().units.get(id), reset: () => void ([meta, texts] = [null, null]) };
}

export type IndexId = keyof ReturnType<typeof createIndexReader>['queries'];
export type MemoryIndexSet = IndexSet & Readonly<Record<IndexId, IndexSet[string]>>;
