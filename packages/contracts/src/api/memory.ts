// API memory dự án Phase 2 (F15 §6, 02 §11): query `memory.list / get / usage / tryRetrieve / metrics / lint / config`, command
// `memory.eval.run`; ghi đè cấu hình memory của project (F12 R3b, F15 R14) và hàm gộp cấu hình. Đề xuất, commit memory,
// memory cá nhân sửa trực tiếp, dataset từ step run là Phase 3 (command riêng khi tới).
import { z } from 'zod';
import { CursorSchema, IdSchema, TimestampSchema, limitSchema, pageSchema } from '../common.ts';
import {
  DEFAULT_MEMORY_CONFIG,
  MemoryConfigFileSchema,
  MemoryEntryTypeSchema,
  MemoryKindSchema,
  MemoryLevelSchema,
  MemoryScopeSchema,
  MemoryStatusSchema,
  MemoryStrategyIdSchema,
  MemoryTierSchema,
  MemoryUnitIdSchema,
  MemoryUnitSchema,
  MemoryUsageTotalsSchema,
  SelectionLevelSchema,
  memoryConfigShape,
  type MemoryConfig,
  type MemoryConfigFile,
} from '../memory.ts';
import { MemoryEvalMetricsSchema } from '../memory-pipeline.ts';
import { endpoint } from './endpoint.ts';
import { CommitShaSchema } from './trust.ts';

// ───────────────────────── Ghi đè của project (F12 R3b) ─────────────────────────

/**
 * Phần `memory` của cài đặt project (trên máy, `projects.settings_json`): mỗi khoá có mặt thì thắng
 * `.aidev/memory.yaml`. `enabled: false` tắt memory của project. Nguồn `wiki` trên máy là Phase 3 (F15 R6).
 */
export const ProjectMemorySettingsSchema = z.strictObject({
  enabled: z.boolean().optional(),
  level: memoryConfigShape.level.optional(),
  retrieval: memoryConfigShape.retrieval.optional(),
  consolidate: memoryConfigShape.consolidate.optional(),
  holdout: memoryConfigShape.holdout.optional(),
});
export type ProjectMemorySettings = z.infer<typeof ProjectMemorySettingsSchema>;

/**
 * Cấu hình memory của project: mặc định ← `.aidev/memory.yaml` (commit cấu hình) ← ghi đè trên máy. Ràng buộc nhóm
 * (02 §12.1) áp sau hàm này, ở engine.
 */
export function resolveMemoryConfig(
  file: MemoryConfigFile | null,
  project: ProjectMemorySettings = {},
): MemoryConfig & { enabled: boolean } {
  const d = DEFAULT_MEMORY_CONFIG;
  return {
    enabled: project.enabled ?? true,
    level: project.level ?? file?.level ?? d.level,
    retrieval: project.retrieval ?? file?.retrieval ?? d.retrieval,
    consolidate: project.consolidate ?? file?.consolidate ?? d.consolidate,
    types: file?.types ?? d.types,
    sources: { episodes: file?.sources?.episodes ?? d.sources.episodes },
    holdout: project.holdout ?? file?.holdout ?? d.holdout,
  };
}

// ───────────────────────── Query ─────────────────────────

const count = z.number().int().nonnegative();

/** File lõi M0 (F15 R1) ở gốc repo; tab Memory cảnh báo khi lớn hơn `MEMORY_CORE_WARN_BYTES` (F12 R3b). */
export const MEMORY_CORE_FILES = ['CLAUDE.md', 'AGENTS.md'] as const;
export const MEMORY_CORE_WARN_BYTES = 8 * 1024;

/**
 * `memory.config({projectId})` (tab Memory, F12 R3b; T-12-33): cấu hình memory ở commit cấu hình hiện tại của project.
 * `effective` = `resolveMemoryConfig(file.values, project)`; ràng buộc nhóm (`restrict.memoryProposals: deny` → không chạy
 * consolidator, F15 R36) chưa áp, đọc ở `project.config.teamConstraints`. Holdout chỉ lưu, Phase 2 chưa chạy (R52).
 */
export const MemoryConfigOutputSchema = z.strictObject({
  configSha: CommitShaSchema,
  effective: z.strictObject({
    enabled: z.boolean(),
    ...memoryConfigShape,
    types: z.array(MemoryEntryTypeSchema.exclude(['moc'])),
    sources: z.strictObject({ episodes: z.boolean() }),
  }),
  /** `.aidev/memory.yaml`: `values` null khi không có file hoặc file bị bỏ qua; `issue` = lý do ngắn (sai, major lạ, quá lớn…). */
  file: z.strictObject({ present: z.boolean(), values: MemoryConfigFileSchema.nullable(), issue: z.string().max(200).nullable() }),
  /** Ghi đè đang lưu trên máy (`ProjectSettingsV2.memory`). */
  project: ProjectMemorySettingsSchema,
  /** File lõi có ở commit cấu hình; `bytes` null = không phải file thường (symlink, thư mục…) hay không đọc được. Không trả nội dung. */
  coreFiles: z.array(z.strictObject({ path: z.enum(MEMORY_CORE_FILES), bytes: count.nullable() })).max(MEMORY_CORE_FILES.length),
});
export type MemoryConfigOutput = z.infer<typeof MemoryConfigOutputSchema>;
const ratio = z.number().min(0).max(1);
/** Khoảng thời gian của số liệu trên máy này (R44, R49, R51). */
export const MemoryRangeSchema = z.enum(['7d', '30d', '90d']);
export const MEMORY_PAGE_MAX = 500;

export const MemoryListFilterSchema = z.strictObject({
  scope: MemoryScopeSchema.optional(),
  type: MemoryEntryTypeSchema.optional(),
  tag: z.string().min(1).max(100).optional(),
  /** File hay glob: mục có `paths` khớp. */
  path: z.string().min(1).max(500).optional(),
  status: MemoryStatusSchema.optional(),
  needsVerify: z.boolean().optional(),
  /** "Mâu thuẫn" (R43): lint R21 hoặc `memory.conflicts` R37 đã báo. */
  conflicting: z.boolean().optional(),
  /** "Có thể bỏ" (R44): không được chèn hay đọc trong 90 ngày trên máy này. */
  unused: z.boolean().optional(),
  /** "Mồ côi" (R21): không thuộc MOC nào và không có liên kết nào. */
  orphan: z.boolean().optional(),
  /** Ngôn ngữ của mục (R19), engine nhận biết từ nội dung. */
  lang: z.enum(['vi', 'ja', 'en']).optional(),
  text: z.string().min(1).max(200).optional(),
});

/** Một dòng của màn Memory (R55). `needsVerify` = lý do, `null` khi không cần. Số đếm là của máy này, 30 ngày. */
export const MemoryListItemSchema = z.strictObject({
  id: MemoryUnitIdSchema,
  scope: MemoryScopeSchema,
  tier: MemoryTierSchema,
  kind: MemoryKindSchema,
  title: z.string(),
  summary: z.string(),
  tags: z.array(z.string()),
  status: MemoryStatusSchema,
  needsVerify: z.string().nullable(),
  /** Đường dẫn file trong repo (mục nhóm). */
  path: z.string().nullable(),
  injected30d: count,
  read30d: count,
});
export type MemoryListItem = z.infer<typeof MemoryListItemSchema>;

export const MemoryListInputSchema = z.strictObject({
  projectId: IdSchema,
  filter: MemoryListFilterSchema.optional(),
  cursor: CursorSchema.optional(),
  limit: limitSchema(MEMORY_PAGE_MAX, 100),
});

export const MemoryGetInputSchema = z.strictObject({ projectId: IdSchema, id: MemoryUnitIdSchema });
/** Một mục (nội dung đã che secret, INV-12) + backlink + lần dùng gần nhất trên máy này (R55). */
export const MemoryGetOutputSchema = z.strictObject({
  unit: MemoryUnitSchema,
  backlinks: z.array(MemoryUnitIdSchema),
  injected30d: count,
  read30d: count,
  lastSessionId: IdSchema.nullable(),
});

export const MemoryUsageInputSchema = z.strictObject({
  projectId: IdSchema,
  entryId: MemoryUnitIdSchema.optional(),
  range: MemoryRangeSchema.default('30d'),
  cursor: CursorSchema.optional(),
  limit: limitSchema(MEMORY_PAGE_MAX, 100),
});
/** Số lần dùng từng unit (R31): được chèn, được chọn ở shadow, bị cắt vì hết trần, được agent đọc. */
export const MemoryUsageItemSchema = z.strictObject({
  unitId: MemoryUnitIdSchema,
  scope: MemoryScopeSchema,
  selected: count,
  shadowSelected: count,
  cutByBudget: count,
  read: count,
  lastAt: TimestampSchema.nullable(),
});
export const MemoryUsageOutputSchema = z.strictObject({
  /** Chi phí memory của project trong khoảng (R47); `*Est` là ước lượng. */
  totals: MemoryUsageTotalsSchema,
  items: z.array(MemoryUsageItemSchema).max(MEMORY_PAGE_MAX),
  nextCursor: CursorSchema.nullable(),
});

/** "Thử truy xuất" (R57): không ghi `memory_usage`, không gọi Jev ở Phase 2. */
export const MemoryTryRetrieveInputSchema = z.strictObject({
  projectId: IdSchema,
  request: z.string().min(1).max(10_000),
  files: z.array(z.string().min(1).max(500)).max(200),
  level: MemoryLevelSchema.optional(),
  /** Vắng → chiến lược `active` + `shadow` của project. */
  strategies: z.array(MemoryStrategyIdSchema).min(1).max(5).optional(),
});
export const MemoryTryRetrieveOutputSchema = z.strictObject({
  level: MemoryLevelSchema,
  capTokens: count,
  results: z.array(
    z.strictObject({
      strategy: MemoryStrategyIdSchema,
      mode: z.enum(['active', 'shadow', 'manual']),
      items: z.array(
        z.strictObject({
          unitId: MemoryUnitIdSchema,
          title: z.string(),
          level: SelectionLevelSchema,
          score: z.number(),
          signals: z.array(z.strictObject({ name: z.string(), value: z.number() })),
          cut: z.boolean(),
        }),
      ),
      tokensEst: count,
      /** Khối sẽ chèn (đã che secret); `null` = không chèn (R32). */
      block: z.string().nullable(),
    }),
  ),
});

export const MemoryRangeInputSchema = z.strictObject({ projectId: IdSchema, range: MemoryRangeSchema.default('30d') });
/** Chỉ số dùng thật trên máy này (R51 phần Phase 2) + chi phí theo mức và chiến lược (R49). */
export const MemoryMetricsOutputSchema = z.strictObject({
  strategies: z.array(
    z.strictObject({
      strategy: MemoryStrategyIdSchema,
      mode: z.enum(['active', 'shadow']),
      steps: count,
      selected: count,
      /** Tỉ lệ mục được chèn mà agent đọc. */
      readRate: ratio.nullable(),
      /** Tỉ lệ mục "cần xác minh" bị chèn. */
      needsVerifyRate: ratio.nullable(),
    }),
  ),
  cost: z.array(z.strictObject({ level: MemoryLevelSchema, strategy: MemoryStrategyIdSchema, totals: MemoryUsageTotalsSchema })),
});

/** Mã lint (R21). Lỗi làm `verify` fail; cảnh báo thì không. */
export const MEMORY_LINT_ERRORS = ['invalid_format', 'unsupported_schema', 'duplicate_id', 'broken_link', 'supersedes_cycle'] as const;
export const MEMORY_LINT_WARNINGS = ['orphan', 'paths_no_match', 'moc_missing_entry', 'duplicate_title'] as const;
export const MemoryLintIssueSchema = z.strictObject({
  severity: z.enum(['error', 'warning']),
  code: z.enum([...MEMORY_LINT_ERRORS, ...MEMORY_LINT_WARNINGS]),
  /** File trong repo (`.aidev/memory/…`). */
  file: z.string().nullable(),
  unitId: MemoryUnitIdSchema.nullable(),
  /** Đường dẫn trường lỗi (theo zod), ví dụ `summary`. */
  field: z.string().max(200).nullable(),
  message: z.string().max(500),
});
export type MemoryLintIssue = z.infer<typeof MemoryLintIssueSchema>;
export const MemoryLintOutputSchema = z.strictObject({
  /** Tree hash `.aidev/memory` ở commit cấu hình; `null` khi project chưa có kho. */
  treeHash: z.string().nullable(),
  units: count,
  issues: z.array(MemoryLintIssueSchema).max(MEMORY_PAGE_MAX),
  truncated: z.boolean(),
});

// ───────────────────────── Command ─────────────────────────

/** Chạy eval offline (R13, R51): không gọi mạng; kết quả ghi `memory_eval_runs`. */
export const MemoryEvalRunInputSchema = z.strictObject({
  projectId: IdSchema,
  strategies: z.array(MemoryStrategyIdSchema).min(1).max(5),
  levels: z.array(MemoryLevelSchema).min(1).max(3).optional(),
});
export const MemoryEvalRunOutputSchema = z.strictObject({
  runId: IdSchema,
  datasetHash: z.string().regex(/^[0-9a-f]{64}$/),
  rows: count,
  metrics: z.array(MemoryEvalMetricsSchema),
});

export const memoryQueries = {
  'memory.list': endpoint(MemoryListInputSchema, pageSchema(MemoryListItemSchema, MEMORY_PAGE_MAX)),
  'memory.get': endpoint(MemoryGetInputSchema, MemoryGetOutputSchema),
  'memory.usage': endpoint(MemoryUsageInputSchema, MemoryUsageOutputSchema),
  'memory.tryRetrieve': endpoint(MemoryTryRetrieveInputSchema, MemoryTryRetrieveOutputSchema),
  'memory.metrics': endpoint(MemoryRangeInputSchema, MemoryMetricsOutputSchema),
  'memory.lint': endpoint(z.strictObject({ projectId: IdSchema }), MemoryLintOutputSchema),
  'memory.config': endpoint(z.strictObject({ projectId: IdSchema }), MemoryConfigOutputSchema),
} as const;

export const memoryCommands = {
  'memory.eval.run': endpoint(MemoryEvalRunInputSchema, MemoryEvalRunOutputSchema),
} as const;
