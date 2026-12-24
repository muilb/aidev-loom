// @aidev/service-memory — memory dự án (F15): nguồn `team` / `episodes` / `personal`, index, `score@1` / `navigate@1`,
// `Packer`, đo `memory_usage`, lint, eval; cài đặt interface của ADR-011 (khai ở `contracts`).
// Khung do T-15-02 tạo (ADR-013 §2, §4: trần `size-check` 2 000 dòng, mức rủi ro 2). Phụ thuộc theo Q1-F15-1: chỉ
// `@aidev/contracts`, `@aidev/kernel` (API công khai), npm `yaml`; không import package dịch vụ nào (`services-dag`).
import { type ApiParsedInput, resolveMemoryConfig } from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';
import { type BrowseDeps, getMemory, listMemory } from './browse.ts';
import { configHandler, type CoreFileSizes } from './config-query.ts';
import { createEpisodeSource } from './episodes.ts';
import type { MemoryIndexDb } from './index-store.ts';
import { createMemoryIndexes } from './indexes.ts';
import type { RepoFiles } from './lint.ts';
import { atConfig, type ConfigCommit, lintHandler, notConfigured } from './lint-query.ts';
import { createPersonalSource } from './personal.ts';
import { fail } from './public.ts';
import { MEMORY_CONFIG_FILE, type MemorySnapshotDeps, parseMemoryConfigFile } from './snapshot.ts';
import { createTeamSource, type MemoryTreeReader, type TeamSource } from './team-source.ts';
import { tryRetrieve } from './try-retrieve.ts';
import { createUsageReader, type ProjectMemoryTotals, type UsageReader } from './usage-query.ts';
import { createVerifyMarker, type VerifyGit } from './verify.ts';

export { FRONTMATTER_LIMITS, MEMORY_DIR, type TeamEntry } from './entry.ts';
export { createEpisodeSource, EPISODE_LIMITS, EPISODE_TAGS, type MemoryDb } from './episodes.ts';
export { contextFiles, tagMatcher } from './context.ts';
export type { MemoryIndexDb } from './index-store.ts';
export { INDEX_LIMITS, INDEX_SIGNALS, type MemoryIndexSet } from './index-view.ts';
export { createMemoryIndexes, type MemoryIndexes, type MemoryView, type OpenOptions, type SourceState } from './indexes.ts';
export { lintMemory, lintStore, type MemoryLintReport, type RepoFiles } from './lint.ts';
export type { ConfigCommit } from './lint-query.ts';
export type { CoreFileSizes } from './config-query.ts';
export { createNavigateStrategy, NAVIGATE_ID, NAVIGATE_QUERY_LIMIT, NAVIGATE_SIGNALS, type NavigateTrace } from './navigate.ts';
export { estimateMemoryTokens, MEMORY_BLOCK_CLOSE, MEMORY_BLOCK_OPEN, memoryPacker, PACKER_LIMITS, type PackedDetail, packMemory } from './packer.ts';
export { createPersonalSource, PERSONAL_MAX } from './personal.ts';
export { createReadMeter, type ReadMeterDeps, type WorktreeMemoryFile } from './reads.ts';
export { createScoreStrategy, SCORE_ID, SCORE_WEIGHTS, SCORE_ZONES, type ScoreTrace } from './score.ts';
export { createMemoryGateway, type MemoryBlockStore, type MemorySelectDeps, requestFiles, type StoredBlock, unitsHash } from './select.ts';
export { runShadow, SHADOW_BUDGET_MS, type ShadowResult, type ShadowRun, type ShadowSkip, shadowUsage, type TokenEstimate } from './shadow.ts';
export { MEMORY_CONFIG_FILE, MEMORY_CONFIG_MAX_BYTES, type MemoryProjectRef, type MemorySnapshotConfig, type MemorySnapshotDeps, memorySnapshotSlots, type MemorySnapshotVersions, parseMemoryConfigFile } from './snapshot.ts';
export { createTeamSource, MEMORY_STORE_LIMITS, type MemoryTree, type MemoryTreeReader, NO_STORE_VERSION, type TeamMemory, type TeamSource } from './team-source.ts';
export { type ChangedSince, type ChangeQuery, createVerifyMarker, retrieveVerified, VERIFY_LIMITS, type VerifyGit, type VerifyMarker, type VerifyMarks, withVerify } from './verify.ts';

/**
 * Cổng engine-host nối cho `service-memory`; task sau thêm trường tuỳ chọn.
 */
export interface MemoryDeps {
  /** Lỗi không làm hỏng request (ví dụ mục memory sai định dạng, F15 R18): engine-host ghi log. */
  readonly onError?: (err: unknown) => void;
  /** Đọc `.aidev/memory/` ở một commit (T-15-03) cho `createTeamSource`; vắng = engine chưa nối git. */
  readonly tree?: MemoryTreeReader;
  /** DB của engine: `createEpisodeSource`, `createPersonalSource` (T-15-04), index và `memory_usage` (T-15-16). */
  readonly db?: MemoryIndexDb;
  /** Mọi đường dẫn ở một commit, cho lint `paths` (T-15-13) và nhãn "cần xác minh" (T-15-07). */
  readonly files?: RepoFiles;
  /** Commit cấu hình hiện tại của project (T-15-13). */
  readonly commit?: ConfigCommit;
  /** `.aidev/memory.yaml` ở một commit, cho `memory.tryRetrieve` (T-15-16). */
  readonly configFile?: MemorySnapshotDeps['configFile'];
  /** Git cho nhãn "cần xác minh" (T-15-07); vắng = không gắn nhãn. */
  readonly verify?: VerifyGit;
  /** Chi phí memory của project (R47, T-15-12) cho `memory.usage`; vắng = query trả `not_configured`. */
  readonly totals?: ProjectMemoryTotals;
  /** Kích thước `CLAUDE.md` / `AGENTS.md` ở commit cấu hình, cho `memory.config` (T-12-33); vắng = query trả `not_configured`. */
  readonly coreFiles?: CoreFileSizes;
  readonly now?: () => number;
}

/** Phần cần cả git lẫn DB; dựng ở lần hỏi đầu tiên, không phải lúc mở engine. */
function createQueries(deps: MemoryDeps, team: TeamSource | undefined, usage: () => UsageReader) {
  const { db, files, commit, configFile, onError } = deps;
  if (!db || !team || !files || !commit || !configFile) throw notConfigured();
  const sources = { team, episodes: createEpisodeSource({ db }), personal: createPersonalSource({ db }) };
  const verify = deps.verify ? createVerifyMarker({ files, git: deps.verify, onError }) : undefined;
  const browse: BrowseDeps = { sources, files, verify, usage: usage() };
  const indexes = createMemoryIndexes({ db, onError });
  return {
    list: (input: ApiParsedInput<'memory.list'>) => atConfig(commit, input.projectId, onError, (at) => listMemory(browse, at, input)),
    get: (input: ApiParsedInput<'memory.get'>) => atConfig(commit, input.projectId, onError, (at) => getMemory(browse, at, input.id)),
    tryRetrieve: (input: ApiParsedInput<'memory.tryRetrieve'>) => atConfig(commit, input.projectId, onError, async (at) => {
      const { file, issue } = parseMemoryConfigFile(await configFile(at.root, at.configSha));
      if (issue !== undefined) onError?.(new Error(`${MEMORY_CONFIG_FILE} ở ${at.configSha.slice(0, 12)} bị bỏ qua (${issue}), dùng cấu hình mặc định`));
      return tryRetrieve({ sources, indexes, verify }, at, resolveMemoryConfig(file, at.settings), input);
    }),
  };
}

const once = <T>(make: () => T): (() => T) => {
  let made: { value: T } | undefined;
  return () => (made ??= { value: make() }).value;
};

/** Đăng ký handler của `service-memory` lên router. `memory.metrics`, `memory.eval.run` do task F15 sau thêm. */
export function registerMemoryHandlers(router: KernelRouter, deps: MemoryDeps = {}): void {
  const team = deps.tree ? createTeamSource({ reader: deps.tree, onError: deps.onError }) : undefined;
  const usage = once(() => {
    if (!deps.db) throw fail('unsupported', 'not_configured', 'Engine chưa nối DB cho memory');
    return createUsageReader(deps.db, deps.now ?? Date.now, deps.totals);
  });
  const queries = once(() => createQueries(deps, team, usage));
  router.handle('memory.lint', lintHandler({ team, files: deps.files, commit: deps.commit, onError: deps.onError }));
  router.handle('memory.list', async (input) => queries().list(input));
  router.handle('memory.get', async (input) => queries().get(input));
  router.handle('memory.usage', async (input) => usage().report(input));
  router.handle('memory.tryRetrieve', async (input) => queries().tryRetrieve(input));
  router.handle('memory.config', configHandler({ commit: deps.commit, configFile: deps.configFile, coreFiles: deps.coreFiles, onError: deps.onError }));
}
