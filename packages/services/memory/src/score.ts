// Chiến lược `score@1` (F15 R24; T-15-06): chấm điểm từng unit theo các tín hiệu tất định, chia vùng, không gọi Jev (Phase 2:
// vùng không chắc đi theo nhánh "không được hỏi" của R28 — đưa vào theo điểm, `Packer` cắt khi hết trần). Trọng số và mốc vùng
// là hằng số; đổi bằng ADR kèm báo cáo eval (R53). Tín hiệu lấy từ index `fts`, `paths`, `links` (T-15-05) và dữ liệu của unit.
import type { IndexSet, MemoryUnit, RetrievalContext, RetrievalStrategy, Selection, SelectionItem, UnitLookup } from '@aidev/contracts';
import { contextFiles, tagMatcher } from './context.ts';
import { EPISODE_TAGS } from './episodes.ts';

export const SCORE_ID = 'score@1';

/** Trọng số R24. */
export const SCORE_WEIGHTS = { paths: 3, ftsMax: 2, tags: 1, link: 1, role: 0.5, episode: 2, needsVerify: -2 } as const;
/** Mốc vùng R24: ≥ `certain` chắc chắn; [`uncertain`, `certain`) không chắc; dưới `uncertain` bỏ. */
export const SCORE_ZONES = { certain: 4, uncertain: 2 } as const;
/** Loại được cộng điểm theo vai trò review (R24). */
const REVIEW_KINDS = new Set(['convention', 'pitfall']);
const REVIEW_ROLES = new Set(['reviewer', 'review']);
/** Trần số kết quả mỗi lần hỏi index (như `navigate@1`). */
const QUERY_LIMIT = 500;

/** Vết gỡ lỗi (không có schema chung, R10). */
export interface ScoreTrace {
  strategy: typeof SCORE_ID;
  files: number;
  candidates: number;
  certain: number;
  uncertain: number;
  missing: string[];
}

const round = (n: number): number => Math.round(n * 1000) / 1000;

/**
 * Tạo `score@1` trên tập unit của index đang dùng (`units` tra `kind`, `tags`, `status`, `needsVerify`). Tín hiệu:
 * - `paths` +3: glob của unit khớp file ở R23 (mục kho nhóm, memory cá nhân; không áp cho episode);
 * - `fts` +0…2: BM25 trên yêu cầu + tiêu đề + finding, chia cho điểm cao nhất của lần hỏi rồi nhân 2;
 * - `tags` +1: tag trùng từ trong yêu cầu, `id` workflow hay vai trò (cùng bộ so với `navigate@1`; không áp cho episode);
 * - `link` +1: được một unit vùng chắc chắn liên kết tới (1 bước, chiều đi);
 * - `role` +0,5: vai trò review và loại `convention` / `pitfall`;
 * - `episode` +2: episode chạm ≥ 1 file ở R23 và có finding hoặc check fail;
 * - `needs_verify` −2: mục cần xác minh (R42).
 * MOC có `paths` khớp luôn vào ở cấp `map`. Mục `deprecated` / `superseded` không bao giờ là ứng viên.
 */
export function createScoreStrategy(units: UnitLookup): RetrievalStrategy {
  return {
    id: SCORE_ID,
    retrieve(ctx: RetrievalContext, indexes: IndexSet): Selection {
      const files = contextFiles(ctx);
      const trace: ScoreTrace = { strategy: SCORE_ID, files: files.length, candidates: 0, certain: 0, uncertain: 0, missing: [] };
      const { fts, paths, links } = { fts: indexes['fts'], paths: indexes['paths'], links: indexes['links'] };
      for (const [id, ix] of Object.entries({ fts, paths, links })) if (!ix) trace.missing.push(id);

      const signals = new Map<string, Map<string, number>>();
      const add = (id: string, name: string, value: number) => {
        const u = units(id);
        if (!u || u.status !== 'active' || value === 0) return;
        const s = signals.get(id) ?? new Map<string, number>();
        s.set(name, value);
        signals.set(id, s);
      };
      const episode = (u: MemoryUnit | undefined) => u?.kind === 'episode';

      const pathHits = paths && files.length > 0 ? paths.query({ paths: files, limit: QUERY_LIMIT }) : [];
      const matched = new Set(pathHits.map((h) => h.unitId));
      for (const id of matched) {
        const u = units(id);
        if (episode(u)) {
          if (u?.tags.includes(EPISODE_TAGS.finding) || u?.tags.includes(EPISODE_TAGS.checkFailed)) add(id, 'episode', SCORE_WEIGHTS.episode);
        } else add(id, 'paths', SCORE_WEIGHTS.paths);
      }

      if (fts) {
        const text = [ctx.request, ctx.sessionTitle, ...ctx.findings.map((f) => f.title)].filter((s) => s.trim() !== '').join('\n');
        const bm = text === '' ? [] : fts.query({ text, limit: QUERY_LIMIT }).filter((h) => h.signal === 'fts' && h.raw > 0);
        const top = Math.max(0, ...bm.map((h) => h.raw));
        for (const h of bm) add(h.unitId, 'fts', round((h.raw / top) * SCORE_WEIGHTS.ftsMax));
        // Ứng viên theo tag: index so tag với yêu cầu, `id` workflow, vai trò; xác nhận bằng cùng bộ so với `navigate@1`.
        const asked = [ctx.request, ctx.workflowId, ctx.role].filter((s) => s.trim() !== '').join('\n');
        const hit = tagMatcher(ctx);
        const tagged = asked === '' ? [] : fts.query({ text: asked, limit: QUERY_LIMIT }).filter((h) => h.signal === 'tags');
        for (const h of tagged) {
          const u = units(h.unitId);
          if (u && !episode(u) && u.tags.some(hit)) add(h.unitId, 'tags', SCORE_WEIGHTS.tags);
        }
      }

      if (REVIEW_ROLES.has(ctx.role)) for (const id of signals.keys()) if (REVIEW_KINDS.has(units(id)?.kind ?? '')) add(id, 'role', SCORE_WEIGHTS.role);
      for (const id of signals.keys()) if (units(id)?.needsVerify) add(id, 'needs_verify', SCORE_WEIGHTS.needsVerify);

      const total = (id: string) => [...(signals.get(id)?.values() ?? [])].reduce((a, b) => a + b, 0);
      const certain = [...signals.keys()].filter((id) => total(id) >= SCORE_ZONES.certain).sort();
      if (links && certain.length > 0) {
        const linked = new Set(links.query({ unitIds: certain, limit: QUERY_LIMIT }).filter((h) => h.signal === 'link').map((h) => h.unitId));
        for (const id of linked) add(id, 'link', SCORE_WEIGHTS.link);
      }

      const items: SelectionItem[] = [];
      for (const [id, s] of signals) {
        const u = units(id);
        const score = round(total(id));
        const isMoc = u?.kind === 'moc' && matched.has(id);
        if (!isMoc && score < SCORE_ZONES.uncertain) continue;
        const sure = score >= SCORE_ZONES.certain;
        if (sure) trace.certain++;
        else trace.uncertain++;
        items.push({
          unitId: id,
          level: isMoc ? 'map' : 'summary',
          score,
          signals: [...s].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([name, value]) => ({ name, value })),
          // Vùng không chắc không hỏi Jev ở Phase 2: đưa vào theo điểm (R28 nhánh "không được hỏi").
          reason: sure || isMoc ? 'engine' : 'default',
        });
      }
      trace.candidates = signals.size;
      items.sort((a, b) => b.score - a.score || (a.unitId < b.unitId ? -1 : a.unitId > b.unitId ? 1 : 0));
      return { items, trace };
    },
  };
}
