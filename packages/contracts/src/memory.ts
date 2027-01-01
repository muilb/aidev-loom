// Memory dự án — dữ liệu (F15 R7, R14, R15, R31, R46, R47; ADR-011): `MemoryUnit`, `SourceRef`, `Selection`,
// `PackedBlock`, frontmatter của mục trong `.aidev/memory/`, `.aidev/memory.yaml`, `usage.memory`, bản ghi
// `memory_usage`. Interface của pipeline (nguồn, index, chiến lược, packer, eval, consolidator) ở `memory-pipeline.ts`.
// Ràng buộc cần cả kho (id trùng, link hỏng, `supersedes` thành vòng, tên file) là việc của lint (R21, `service-memory`).
import { z } from 'zod';
import { MEMORY_LEVELS } from './workflow.ts';

// ───────────────────────── Tầng, phạm vi, mức ─────────────────────────

/** Tầng của unit (R1, R7). `code_map` (M5) giữ chỗ, chưa có nguồn ở v1 (R5). */
export const MEMORY_TIERS = ['episodic', 'semantic', 'procedural', 'code_map'] as const;
export const MemoryTierSchema = z.enum(MEMORY_TIERS);
export type MemoryTier = z.infer<typeof MemoryTierSchema>;

/** Phạm vi (R7): `local` = M2 episode trên máy. */
export const MEMORY_SCOPES = ['team', 'personal', 'wiki', 'local'] as const;
export const MemoryScopeSchema = z.enum(MEMORY_SCOPES);
export type MemoryScope = z.infer<typeof MemoryScopeSchema>;

export const MEMORY_STATUSES = ['active', 'deprecated', 'superseded'] as const;
export const MemoryStatusSchema = z.enum(MEMORY_STATUSES);
export type MemoryStatus = z.infer<typeof MemoryStatusSchema>;

/** `type` của mục trong kho nhóm (R1, §4.3). `moc` = trang mục lục (R16). */
export const MEMORY_ENTRY_TYPES = ['convention', 'decision', 'pitfall', 'howto', 'domain', 'moc'] as const;
export const MemoryEntryTypeSchema = z.enum(MEMORY_ENTRY_TYPES);
export type MemoryEntryType = z.infer<typeof MemoryEntryTypeSchema>;

/** Mức memory (R46): trần khối theo % context của model của bước. Một nguồn với `memory:` của bước (`workflow.ts`). */
export const MemoryLevelSchema = z.enum(MEMORY_LEVELS);
export type MemoryLevel = z.infer<typeof MemoryLevelSchema>;

/**
 * Điểm xuất phát của trần (R46, eval chốt lại — R53): % `ModelInfo.contextTokens` (chưa biết → 200 000), không vượt
 * 50 % phần context còn trống.
 */
export const MEMORY_LEVEL_CAP_PERCENT: Readonly<Record<MemoryLevel, number>> = { lean: 2, standard: 5, deep: 10 };
export const MEMORY_DEFAULT_CONTEXT_TOKENS = 200_000;
export const MEMORY_MAX_FREE_CONTEXT_SHARE = 0.5;

/** Trần token của khối memory (R46): theo mức, cửa sổ context và phần còn trống. */
export function memoryCapTokens(level: MemoryLevel, contextTokens: number | undefined, freeTokens?: number): number {
  const window = contextTokens ?? MEMORY_DEFAULT_CONTEXT_TOKENS;
  const byLevel = Math.floor((window * MEMORY_LEVEL_CAP_PERCENT[level]) / 100);
  if (freeTokens === undefined) return byLevel;
  return Math.max(0, Math.min(byLevel, Math.floor(freeTokens * MEMORY_MAX_FREE_CONTEXT_SHARE)));
}

// ───────────────────────── Nguồn trích dẫn và unit ─────────────────────────

/** `id` của mục trong kho nhóm (R15); cũng là tên file `<id>.md`. */
export const MemoryEntryIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{2,60}$/);
/** `id` của unit: duy nhất trong `(source, version)` (R7); mục cá nhân, episode có dạng riêng (`ca-nhan:12`). */
export const MemoryUnitIdSchema = z.string().min(1).max(200);
const sha = z.string().regex(/^[0-9a-f]{7,64}$/);

/** Một nguồn trích dẫn (R15): có ít nhất một trong `session`, `pr`, `sha`, `doc`, `wiki`. */
export const SourceRefSchema = z
  .strictObject({
    session: z.string().min(1).max(200).optional(),
    pr: z.number().int().positive().optional(),
    sha: sha.optional(),
    /** Đường dẫn tài liệu trong repo. */
    doc: z.string().min(1).max(500).optional(),
    /** Key trang wiki (R6). */
    wiki: z.string().min(1).max(200).optional(),
  })
  .refine((s) => Object.values(s).some((v) => v !== undefined), { message: 'source_empty' });
export type SourceRef = z.infer<typeof SourceRefSchema>;

/** `kind` của unit (R7): loại mục kho nhóm, `episode`, hay `wiki:<type>`. */
export const MemoryKindSchema = z.union([MemoryEntryTypeSchema, z.literal('episode'), z.string().regex(/^wiki:[a-z]{1,30}$/)]);
export type MemoryKind = z.infer<typeof MemoryKindSchema>;

/** Đơn vị chung của mọi tầng (R7). */
export const MemoryUnitSchema = z.strictObject({
  id: MemoryUnitIdSchema,
  tier: MemoryTierSchema,
  scope: MemoryScopeSchema,
  kind: MemoryKindSchema,
  title: z.string().min(1).max(200),
  summary: z.string().max(1000),
  body: z.string().optional(),
  paths: z.array(z.string().min(1).max(500)),
  tags: z.array(z.string().min(1).max(100)),
  /** `id` của unit khác: `related` + `[[id]]` trong thân. */
  links: z.array(MemoryUnitIdSchema),
  status: MemoryStatusSchema,
  /** Nhãn "cần xác minh" (R42), không đổi file. */
  needsVerify: z.strictObject({ reason: z.string().min(1).max(200) }).optional(),
  provenance: z.strictObject({
    source: z.string().min(1).max(100),
    version: z.string().min(1).max(200),
    path: z.string().min(1).max(500).optional(),
    sources: z.array(SourceRefSchema).optional(),
  }),
});
export type MemoryUnit = z.infer<typeof MemoryUnitSchema>;

// ───────────────────────── Mục trong `.aidev/memory/` (R15) ─────────────────────────

export const MEMORY_ENTRY_LIMITS = {
  titleChars: 80,
  summaryChars: 200,
  bodyBytes: 2048,
  mocBodyBytes: 8192,
  paths: 20,
  tags: 10,
  related: 20,
} as const;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/**
 * Frontmatter của một mục (R15, §4.3). Trường lạ → lỗi. `sources` bắt buộc trừ `type: moc`. Mục sai → không vào index,
 * hiện lỗi ở màn Memory, session không fail (R18).
 */
export const MemoryFrontmatterSchema = z
  .strictObject({
    id: MemoryEntryIdSchema,
    title: z.string().trim().min(1).max(MEMORY_ENTRY_LIMITS.titleChars),
    summary: z
      .string()
      .trim()
      .min(1)
      .max(MEMORY_ENTRY_LIMITS.summaryChars)
      .refine((s) => !/[\r\n]/.test(s), { message: 'summary_one_line' }),
    type: MemoryEntryTypeSchema,
    paths: z.array(z.string().min(1).max(500)).max(MEMORY_ENTRY_LIMITS.paths).default([]),
    tags: z.array(z.string().min(1).max(100)).max(MEMORY_ENTRY_LIMITS.tags).default([]),
    related: z.array(MemoryEntryIdSchema).max(MEMORY_ENTRY_LIMITS.related).default([]),
    status: MemoryStatusSchema.default('active'),
    supersedes: z.array(MemoryEntryIdSchema).max(MEMORY_ENTRY_LIMITS.related).default([]),
    sources: z.array(SourceRefSchema).max(50).optional(),
    created: isoDate.optional(),
    updated: isoDate.optional(),
  })
  .refine((f) => f.type === 'moc' || (f.sources !== undefined && f.sources.length > 0), {
    message: 'sources_required',
    path: ['sources'],
  });
export type MemoryFrontmatter = z.infer<typeof MemoryFrontmatterSchema>;

/** Số byte UTF-8 của chuỗi (không cần `TextEncoder`: `contracts` chỉ dùng lib ES). */
export function utf8Bytes(s: string): number {
  let n = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
}

/** Thân mục ≤ 2 KB, MOC ≤ 8 KB (R15). Trả mã lỗi hay `null`. */
export function memoryBodyIssue(type: MemoryEntryType, body: string): 'body_too_large' | null {
  const max = type === 'moc' ? MEMORY_ENTRY_LIMITS.mocBodyBytes : MEMORY_ENTRY_LIMITS.bodyBytes;
  return utf8Bytes(body) > max ? 'body_too_large' : null;
}

/** Các `[[id]]` trong thân (wiki link kiểu Obsidian, R20); bỏ phần `|bí danh` và `#mục`. */
export function memoryWikiLinks(body: string): string[] {
  const out: string[] = [];
  for (const m of body.matchAll(/\[\[([^\]|#\n]+)(?:[#|][^\]\n]*)?\]\]/g)) {
    const id = (m[1] ?? '').trim();
    if (id !== '' && !out.includes(id)) out.push(id);
  }
  return out;
}

// ───────────────────────── `.aidev/memory.yaml` (R14) ─────────────────────────

export const MEMORY_CONFIG_SCHEMA = 'aidev/memory@1';

/** Id chiến lược `<tên>@<major>` (R10, ADR-011); chiến lược là built-in, registry kiểm id có tồn tại. */
export const MemoryStrategyIdSchema = z.string().regex(/^[a-z][a-z0-9_]{0,39}@\d{1,4}$/);
export type MemoryStrategyId = z.infer<typeof MemoryStrategyIdSchema>;
/** Chiến lược built-in v1 (R24, R25, R34, R35). */
export const RETRIEVAL_STRATEGY_IDS = ['score@1', 'navigate@1'] as const;
export const CONSOLIDATOR_IDS = ['session_end@1', 'per_step@1'] as const;

export const MemoryRetrievalConfigSchema = z
  .strictObject({ active: MemoryStrategyIdSchema, shadow: z.array(MemoryStrategyIdSchema).max(5) })
  .refine((r) => !r.shadow.includes(r.active), { message: 'active_in_shadow', path: ['shadow'] })
  .refine((r) => new Set(r.shadow).size === r.shadow.length, { message: 'duplicate_shadow', path: ['shadow'] });
export type MemoryRetrievalConfig = z.infer<typeof MemoryRetrievalConfigSchema>;

/** Phần `.aidev/memory.yaml` dùng chung với ghi đè của project (F12 R3b). */
export const memoryConfigShape = {
  level: MemoryLevelSchema,
  retrieval: MemoryRetrievalConfigSchema,
  consolidate: z.union([MemoryStrategyIdSchema, z.literal('off')]),
  /** % session chạy không memory để đo (R52), mặc định 0. */
  holdout: z.number().int().min(0).max(100),
};

/** `.aidev/memory.yaml` ở commit cấu hình (R14, 02 §3.9b). Mọi khoá tuỳ chọn; thiếu → mặc định. */
export const MemoryConfigFileSchema = z.strictObject({
  schema: z.literal(MEMORY_CONFIG_SCHEMA),
  level: memoryConfigShape.level.optional(),
  retrieval: memoryConfigShape.retrieval.optional(),
  consolidate: memoryConfigShape.consolidate.optional(),
  types: z.array(MemoryEntryTypeSchema.exclude(['moc'])).min(1).optional(),
  /** `wiki` cấu hình trên máy (R6), không ở đây. */
  sources: z.strictObject({ episodes: z.boolean().optional() }).optional(),
  holdout: memoryConfigShape.holdout.optional(),
});
export type MemoryConfigFile = z.infer<typeof MemoryConfigFileSchema>;

/** Cấu hình đã gộp (mặc định ← `.aidev/memory.yaml` ← ghi đè của project). */
export interface MemoryConfig {
  level: MemoryLevel;
  retrieval: MemoryRetrievalConfig;
  consolidate: MemoryStrategyId | 'off';
  types: Exclude<MemoryEntryType, 'moc'>[];
  sources: { episodes: boolean };
  holdout: number;
}

export const DEFAULT_MEMORY_CONFIG: MemoryConfig = {
  level: 'standard',
  retrieval: { active: 'score@1', shadow: ['navigate@1'] },
  consolidate: 'session_end@1',
  types: ['convention', 'pitfall', 'howto', 'decision', 'domain'],
  sources: { episodes: true },
  holdout: 0,
};

// ───────────────────────── Chọn, đóng khối, đo ─────────────────────────

export const SELECTION_LEVELS = ['map', 'summary', 'full'] as const;
export const SelectionLevelSchema = z.enum(SELECTION_LEVELS);
export type SelectionLevel = z.infer<typeof SelectionLevelSchema>;

const signal = z.strictObject({ name: z.string().min(1).max(40), value: z.number() });

/** Kết quả của một chiến lược (R10). `trace` là dữ liệu gỡ lỗi của chiến lược, không có schema chung. */
export const SelectionSchema = z.strictObject({
  items: z.array(
    z.strictObject({
      unitId: MemoryUnitIdSchema,
      level: SelectionLevelSchema,
      score: z.number(),
      signals: z.array(signal),
      reason: z.enum(['engine', 'jev', 'default']),
    }),
  ),
  trace: z.unknown(),
});
export type Selection = z.infer<typeof SelectionSchema>;
export type SelectionItem = Selection['items'][number];

/** Khối memory đã đóng (R11, R26). `text: null` = không chèn (R32). `cut` = unit bị cắt vì hết trần (`reason: budget`). */
export interface PackedBlock {
  text: string | null;
  hash: string | null;
  tokensEst: number;
  cut: string[];
}

const count = z.number().int().nonnegative();

/**
 * Một dòng `memory_usage` (R31; cột của 02 §10.1). `kind: injected` = unit được chọn (cả `mode: shadow`, cả mục bị cắt vì
 * hết trần với `reason: budget`); `kind: read` = lần agent đọc file memory, có `bytesRead`, không có chiến lược, cấp hay
 * lý do. `level` là cấp chèn của unit (`map` / `summary` / `full`, R26); mức memory của bước (R46) nằm ở cấu hình bước.
 */
const usageCommon = {
  unitId: MemoryUnitIdSchema,
  scope: MemoryScopeSchema,
  tier: MemoryTierSchema,
  tokensEst: count,
  decisionId: z.string().min(1).max(100).nullable(),
};
export const MemoryUsageRecordSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('injected'),
    ...usageCommon,
    strategy: MemoryStrategyIdSchema,
    mode: z.enum(['active', 'shadow']),
    level: SelectionLevelSchema,
    score: z.number().nullable(),
    signals: z.array(signal),
    reason: z.enum(['engine', 'jev', 'default', 'budget']),
    bytesRead: z.null(),
  }),
  z.strictObject({
    kind: z.literal('read'),
    ...usageCommon,
    strategy: z.null(),
    mode: z.null(),
    level: z.null(),
    score: z.null(),
    signals: z.array(signal).max(0),
    reason: z.null(),
    bytesRead: count,
  }),
]);
export type MemoryUsageRecord = z.infer<typeof MemoryUsageRecordSchema>;

/**
 * Chi phí memory tách riêng (R47), theo step run và session. `*Est` là **ước lượng** (bộ đếm cục bộ, R11);
 * `consolidateTokens` đo chính xác: bước ghi nhớ lấy từ `agent_turns`, tính vào budget session; lượt "Nhờ AI gom nhóm" lấy từ
 * `memory_group_runs`, không thuộc session nào nên chỉ có ở số của project và báo cáo; `decision*` từ bảng `decisions`.
 */
export const MemoryUsageTotalsSchema = z.strictObject({
  injectTokensEst: count,
  readTokensEst: count,
  consolidateTokens: count,
  decisionCalls: count,
  decisionTokens: count,
});
export type MemoryUsageTotals = z.infer<typeof MemoryUsageTotalsSchema>;
export const EMPTY_MEMORY_USAGE: MemoryUsageTotals = {
  injectTokensEst: 0,
  readTokensEst: 0,
  consolidateTokens: 0,
  decisionCalls: 0,
  decisionTokens: 0,
};
