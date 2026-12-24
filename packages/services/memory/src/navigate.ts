// Chiến lược `navigate@1` (F15 R25; T-15-11): đi theo mục lục thay vì chấm điểm. File ở R23 → MOC có `paths` khớp → các
// mục MOC đó liệt kê có `paths` hoặc `tags` khớp → liên kết 1 bước của các mục đó. Tất định, không dùng FTS, không gọi Jev.
// Mặc định chạy ở chế độ `shadow` (R29, `shadow.ts`): kết quả chỉ để so với `score@1`, không chèn vào prompt.
import type { IndexSet, MemoryUnit, RetrievalContext, RetrievalStrategy, Selection, SelectionItem, UnitLookup } from '@aidev/contracts';
import { contextFiles, tagMatcher } from '@aidev/service-memory-retrieval';

export const NAVIGATE_ID = 'navigate@1';
/** Trần số kết quả mỗi lần hỏi index (spec không nêu): đủ cho kho 5 000 mục, chặn một glob `**` kéo cả kho. */
export const NAVIGATE_QUERY_LIMIT = 500;

/** Tên tín hiệu ghi vào `Selection` và `memory_usage.signals`. */
export const NAVIGATE_SIGNALS = { moc: 'moc_paths', paths: 'paths', tags: 'tags', link: 'link' } as const;

/** Vết gỡ lỗi của một lần chạy (không có schema chung, R10). */
export interface NavigateTrace {
  strategy: typeof NAVIGATE_ID;
  files: number;
  mocs: string[];
  /** Index thiếu (`paths` thiếu → không chọn gì; `links` thiếu → bỏ bước liên kết). */
  missing: string[];
}

const usable = (u: MemoryUnit | undefined): u is MemoryUnit => u !== undefined && u.status === 'active';

/**
 * Tạo `navigate@1` trên tập unit của index đang dùng. `units` tra `kind`, `links`, `tags`, `status` của unit; index `paths`
 * cho biết unit nào có glob khớp file, index `links` cho lân cận 1 bước (cả backlink). Mục `deprecated` / `superseded` không
 * bao giờ được chọn (như R24). Điểm = số tín hiệu khớp; thứ tự theo điểm giảm dần rồi theo `id`.
 */
export function createNavigateStrategy(units: UnitLookup): RetrievalStrategy {
  return {
    id: NAVIGATE_ID,
    retrieve(ctx: RetrievalContext, indexes: IndexSet): Selection {
      const files = contextFiles(ctx);
      const trace: NavigateTrace = { strategy: NAVIGATE_ID, files: files.length, mocs: [], missing: [] };
      const paths = indexes['paths'];
      const links = indexes['links'];
      if (!paths) trace.missing.push('paths');
      if (!links) trace.missing.push('links');
      if (!paths || files.length === 0) return { items: [], trace };

      const matched = new Set(paths.query({ paths: files, limit: NAVIGATE_QUERY_LIMIT }).map((h) => h.unitId));
      const signals = new Map<string, { level: SelectionItem['level']; names: Set<string> }>();
      const add = (id: string, level: SelectionItem['level'], name: string) => {
        const s = signals.get(id) ?? { level, names: new Set<string>() };
        s.names.add(name);
        signals.set(id, s);
      };

      const mocs = [...matched].sort().filter((id) => {
        const u = units(id);
        return usable(u) && u.kind === 'moc';
      });
      trace.mocs = mocs;
      for (const id of mocs) add(id, 'map', NAVIGATE_SIGNALS.moc);

      const tagHit = tagMatcher(ctx);
      const entries = new Set<string>();
      for (const moc of mocs) {
        for (const id of units(moc)?.links ?? []) {
          const u = units(id);
          if (!usable(u) || u.kind === 'moc') continue;
          const byPaths = matched.has(id);
          const byTags = u.tags.some(tagHit);
          if (!byPaths && !byTags) continue;
          entries.add(id);
          if (byPaths) add(id, 'summary', NAVIGATE_SIGNALS.paths);
          if (byTags) add(id, 'summary', NAVIGATE_SIGNALS.tags);
        }
      }

      if (links && entries.size > 0) {
        const hits = links.query({ unitIds: [...entries].sort(), limit: NAVIGATE_QUERY_LIMIT });
        for (const id of new Set(hits.map((h) => h.unitId))) {
          const u = units(id);
          // MOC đã vào ở cấp `map`; backlink từ MOC tới mục của nó không phải tín hiệu mới.
          if (!usable(u) || u.kind === 'moc') continue;
          add(id, 'summary', NAVIGATE_SIGNALS.link);
        }
      }

      const items: SelectionItem[] = [...signals]
        .map(([unitId, s]) => ({
          unitId,
          level: s.level,
          score: s.names.size,
          signals: [...s.names].sort().map((name) => ({ name, value: 1 })),
          reason: 'engine' as const,
        }))
        .sort((a, b) => b.score - a.score || (a.unitId < b.unitId ? -1 : a.unitId > b.unitId ? 1 : 0));
      return { items, trace };
    },
  };
}
