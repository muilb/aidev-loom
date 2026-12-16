// Memory dự án — interface của pipeline (F15 R8–R13, ADR-011) và cổng `MemoryGateway` cho `StepContext.memory`
// (02 §4; khung `StepContext` ở T-06-16 khai cổng này theo Q2-F06-2). Chỉ type: `service-memory` cài ở Phase 2
// (nguồn, index, `score@1`, `navigate@1`, `Packer`, eval); `Consolidator` cài ở Phase 3.
import { z } from 'zod';
import type { ModelInfo, ToolProfile } from './agent.ts';
import {
  MemoryEntryIdSchema,
  MemoryEntryTypeSchema,
  MemoryLevelSchema,
  MemoryStrategyIdSchema,
  MemoryUnitIdSchema,
  type MemoryLevel,
  type MemoryStrategyId,
  type MemoryTier,
  type MemoryUnit,
  type PackedBlock,
  type Selection,
} from './memory.ts';

// ───────────────────────── Nguồn và index ─────────────────────────

/**
 * Chỗ nạp một nguồn: project + commit cấu hình của session (02 §3.9, R2). Nguồn `episodes` / `personal` (DB trên máy)
 * bỏ qua `configSha`; nguồn `wiki` (Phase 3) dùng cấu hình trên máy.
 */
export interface MemoryLoadRef {
  projectId: string;
  /** Thư mục gốc của repo trên máy. */
  root: string;
  /** Commit cấu hình (sha) — không bao giờ đọc working tree. */
  configSha: string;
}

/** Nguồn memory (R8): tất định với cùng `ref`. v1: `team`, `episodes`, `personal`; `wiki` ở Phase 3. */
export interface MemorySource {
  id: string;
  tier: MemoryTier;
  /** Phiên bản nguồn: tree hash `.aidev/memory`, mốc episode, sha vault… (R2, R3, R6). */
  version(ref: MemoryLoadRef): Promise<string>;
  load(ref: MemoryLoadRef): Promise<MemoryUnit[]>;
}

/** Truy vấn index (R9): `fts` dùng `text`, `paths` dùng `paths`, `links` dùng `unitIds` (lân cận 1 bước). */
export interface IndexQuery {
  text?: string;
  paths?: readonly string[];
  unitIds?: readonly string[];
  limit?: number;
}
export interface IndexHit {
  unitId: string;
  signal: string;
  raw: number;
}

/** Index (R9): cache theo `(source, version)`, không commit vào repo; v1 `fts`, `paths`, `links`. */
export interface MemoryIndex {
  id: string;
  build(units: readonly MemoryUnit[], version: string): Promise<void>;
  query(q: IndexQuery): IndexHit[];
}
/** Các index đã dựng, theo `id`. */
export type IndexSet = Readonly<Record<string, MemoryIndex>>;

// ───────────────────────── Chọn và đóng khối ─────────────────────────

/** Ngữ cảnh truy xuất (R23). Jev (`ctx.decider`, R10, R28) thêm ở Phase 3 — Phase 2 không gọi Jev. */
export interface RetrievalContext {
  projectId: string;
  request: string;
  sessionTitle: string;
  stepId: string;
  role: string;
  workflowId: string;
  /** File trong diff hiện tại của session. */
  diffFiles: readonly string[];
  /** File nhắc tới trong yêu cầu. */
  requestFiles: readonly string[];
  /** Finding đang mở. */
  findings: readonly { title: string; files: readonly string[] }[];
  level: MemoryLevel;
}

/** Chiến lược truy xuất (R10): cùng đầu vào (và cùng kết quả Jev) → cùng kết quả. */
export interface RetrievalStrategy {
  id: MemoryStrategyId;
  retrieve(ctx: RetrievalContext, indexes: IndexSet, budgetTokens: number): Selection;
}

export type UnitLookup = (unitId: string) => MemoryUnit | undefined;

/** Đóng khối (R11, R26): theo cấp `map` → `summary` → lần trước → `full`, dừng khi hết trần. Token là ước lượng. */
export interface Packer {
  pack(selection: Selection, units: UnitLookup, capTokens: number, level: MemoryLevel): PackedBlock;
}

// ───────────────────────── Eval (R13, R50, R51) ─────────────────────────

/** Một dòng dataset `.aidev/evals/memory/*.jsonl` (R50). Không chứa code. */
export const MemoryEvalRowSchema = z.strictObject({
  request: z.string().min(1).max(10_000),
  files: z.array(z.string().min(1).max(500)).max(500),
  findings: z.array(z.string().min(1).max(500)).max(100).optional(),
  expected: z.array(MemoryUnitIdSchema).max(200),
  stale: z.array(MemoryUnitIdSchema).max(200).optional(),
  note: z.string().max(1000).optional(),
});
export type MemoryEvalRow = z.infer<typeof MemoryEvalRowSchema>;

const ratio = z.number().min(0).max(1);
/** Chỉ số truy xuất offline của một chiến lược ở một mức (R51). */
export const MemoryEvalMetricsSchema = z.strictObject({
  strategy: MemoryStrategyIdSchema,
  level: MemoryLevelSchema,
  rows: z.number().int().nonnegative(),
  recall: ratio,
  precision: ratio,
  /** Tỉ lệ chọn trúng mục `stale`. */
  staleRate: ratio,
  /** Token ước lượng trung bình của khối. */
  tokensEst: z.number().nonnegative(),
});
export type MemoryEvalMetrics = z.infer<typeof MemoryEvalMetricsSchema>;

/** Eval (R13): chạy chiến lược trên dataset, không gọi mạng. */
export interface MemoryEval {
  run(input: {
    rows: readonly MemoryEvalRow[];
    strategies: readonly MemoryStrategyId[];
    levels: readonly MemoryLevel[];
  }): Promise<MemoryEvalMetrics[]>;
}

// ───────────────────────── Đề xuất (Phase 3) ─────────────────────────

/** Một đề xuất của consolidator (R34, structured output), tối đa 3 mỗi session. */
export const MemoryProposalSchema = z.strictObject({
  title: z.string().min(1).max(80),
  summary: z.string().min(1).max(200),
  body: z.string().max(8192),
  type: MemoryEntryTypeSchema,
  paths: z.array(z.string().min(1).max(500)).max(20),
  tags: z.array(z.string().min(1).max(100)).max(10),
  related: z.array(MemoryEntryIdSchema).max(20),
  action: z.enum(['new', 'update', 'supersede', 'deprecate']).optional(),
  targetId: MemoryEntryIdSchema.optional(),
});
export type MemoryProposal = z.infer<typeof MemoryProposalSchema>;
export const MEMORY_PROPOSALS_MAX = 3;

/** Consolidator (R12): chỉ tạo đề xuất; không ghi file, không commit. Cài ở Phase 3. */
export interface Consolidator {
  id: MemoryStrategyId;
  propose(episodes: readonly MemoryUnit[], existing: readonly MemoryUnit[]): Promise<MemoryProposal[]>;
}

// ───────────────────────── Cổng trong StepContext ─────────────────────────

/** `memory` của bước (F06, F07; R14): `off` hay mức; vắng → mặc định theo project. */
export type StepMemoryConfig = 'off' | { level: MemoryLevel };

/** Bước hỏi khối memory (R22). */
export interface MemorySelectRequest {
  stepRunId: string;
  stepId: string;
  role: string;
  profile: ToolProfile;
  /** Model của bước: trần theo `capabilities.contextTokens` (R46). */
  model: ModelInfo;
  config: StepMemoryConfig | undefined;
}

/**
 * Cổng memory trong `StepContext` (02 §4, R22). Step type không tự đọc kho. Resume / vòng sửa cùng tập unit → khối
 * giống hệt từng byte (R27, R54). `block: null` = không chèn (R32, memory tắt, hay holdout).
 */
export interface MemoryGateway {
  select(req: MemorySelectRequest): Promise<{ block: string | null; blockHash: string | null }>;
}
