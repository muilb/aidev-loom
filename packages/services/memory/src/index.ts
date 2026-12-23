// @aidev/service-memory — memory dự án (F15): nguồn `team` / `episodes` / `personal`, index, `score@1` / `navigate@1`,
// `Packer`, đo `memory_usage`, lint, eval; cài đặt interface của ADR-011 (khai ở `contracts`).
// Khung do T-15-02 tạo (ADR-013 §2, §4: trần `size-check` 2 000 dòng, mức rủi ro 2). Phụ thuộc theo Q1-F15-1: chỉ
// `@aidev/contracts`, `@aidev/kernel` (API công khai), npm `yaml`; không import package dịch vụ nào (`services-dag`).
import type { KernelRouter } from '@aidev/kernel';
import type { MemoryDb } from './episodes.ts';
import type { MemoryTreeReader } from './team-source.ts';

export { FRONTMATTER_LIMITS, MEMORY_DIR, type TeamEntry } from './entry.ts';
export { createEpisodeSource, EPISODE_LIMITS, EPISODE_TAGS, type MemoryDb } from './episodes.ts';
export { contextFiles, tagMatcher } from './context.ts';
export type { MemoryIndexDb } from './index-store.ts';
export { INDEX_LIMITS, INDEX_SIGNALS, type MemoryIndexSet } from './index-view.ts';
export { createMemoryIndexes, type MemoryIndexes, type MemoryView, type OpenOptions, type SourceState } from './indexes.ts';
export { createNavigateStrategy, NAVIGATE_ID, NAVIGATE_QUERY_LIMIT, NAVIGATE_SIGNALS, type NavigateTrace } from './navigate.ts';
export { estimateMemoryTokens, MEMORY_BLOCK_CLOSE, MEMORY_BLOCK_OPEN, memoryPacker, PACKER_LIMITS, type PackedDetail, packMemory } from './packer.ts';
export { createPersonalSource, PERSONAL_MAX } from './personal.ts';
export { createScoreStrategy, SCORE_ID, SCORE_WEIGHTS, SCORE_ZONES, type ScoreTrace } from './score.ts';
export { createMemoryGateway, type MemoryBlockStore, type MemorySelectDeps, requestFiles, type StoredBlock, unitsHash } from './select.ts';
export { runShadow, SHADOW_BUDGET_MS, type ShadowResult, type ShadowRun, type ShadowSkip, shadowUsage, type TokenEstimate } from './shadow.ts';
export { MEMORY_CONFIG_FILE, MEMORY_CONFIG_MAX_BYTES, type MemoryProjectRef, type MemorySnapshotConfig, type MemorySnapshotDeps, memorySnapshotSlots, type MemorySnapshotVersions, parseMemoryConfigFile } from './snapshot.ts';
export { createTeamSource, MEMORY_STORE_LIMITS, type MemoryTree, type MemoryTreeReader, NO_STORE_VERSION, type TeamMemory, type TeamSource } from './team-source.ts';

/**
 * Cổng engine-host nối cho `service-memory`; task sau thêm trường tuỳ chọn.
 */
export interface MemoryDeps {
  /** Lỗi không làm hỏng request (ví dụ mục memory sai định dạng, F15 R18): engine-host ghi log. */
  readonly onError?: (err: unknown) => void;
  /** Đọc `.aidev/memory/` ở một commit (T-15-03) cho `createTeamSource`; vắng = engine chưa nối git. */
  readonly tree?: MemoryTreeReader;
  /** DB của engine cho `createEpisodeSource`, `createPersonalSource` (T-15-04). */
  readonly db?: MemoryDb;
}

/** Đăng ký handler của `service-memory` lên router. Chưa có handler nào (khung rỗng, T-15-02). */
export function registerMemoryHandlers(_router: KernelRouter, _deps: MemoryDeps = {}): void {
  // Chưa có handler: `memory.list / get / usage / tryRetrieve / metrics / lint`, `memory.eval.run` do task F15 thêm.
}
