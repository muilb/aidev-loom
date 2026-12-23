// Phần memory của snapshot session (F15 R54, 02 §3.10; T-15-09): hai khe `memoryVersions` (phiên bản từng nguồn) và
// `memoryConfig` (cấu hình đã gộp + chiến lược `active` / `shadow` + `memoryHoldout`). Lõi lưu và băm khe (T-06-45,
// `runner/snapshot.ts`), không cần cổng lõi riêng. `MemoryService.select` (T-15-10) đọc lại hai khe này để chọn mục đúng
// phiên bản đã chốt lúc tạo session, kể cả khi resume.
import { MEMORY_CONFIG_SCHEMA, MemoryConfigFileSchema, resolveMemoryConfig, type MemoryConfig, type MemoryConfigFile, type MemoryLoadRef, type MemorySource, type ProjectMemorySettings } from '@aidev/contracts';
import type { SnapshotScope, SnapshotSlot } from '@aidev/kernel';
import { parse } from 'yaml';
import { cleanText } from './entry.ts';

/** File cấu hình memory trong repo (R14). */
export const MEMORY_CONFIG_FILE = '.aidev/memory.yaml';
/** Trần cỡ `.aidev/memory.yaml` (spec không nêu): file cấu hình vài dòng; lớn hơn thì bỏ qua như file sai. */
export const MEMORY_CONFIG_MAX_BYTES = 64 * 1024;

/** Project của session ở commit cấu hình đã chốt. */
export interface MemoryProjectRef {
  root: string;
  configSha: string;
  /** Phần `memory` của cài đặt project trên máy (F12 R3b, T-12-33); `{}` khi chưa có. */
  settings: ProjectMemorySettings;
}

export interface MemorySnapshotDeps {
  /** Project + commit cấu hình (`configAt` của session; vắng → commit cấu hình như ngoài session). null = không có project / chưa có commit. */
  project(projectId: string, configAt: string | undefined): Promise<MemoryProjectRef | null>;
  /** `.aidev/memory.yaml` ở commit: nội dung, hay lý do không đọc (quá lớn, không phải UTF-8, symlink); null = không có file. */
  configFile(root: string, sha: string): Promise<{ text: string } | { skipped: string } | null>;
  /** Nguồn v1 (R8); `wiki` ở Phase 3. */
  sources: { team: MemorySource; episodes: MemorySource; personal: MemorySource };
  onError?: ((err: unknown) => void) | undefined;
}

/** Khe `memoryConfig`: cấu hình đã gộp lúc tạo session (R14, R54). */
export interface MemorySnapshotConfig extends MemoryConfig {
  enabled: boolean;
  /** Commit cấu hình đã đọc (02 §3.9): `select` (T-15-10) nạp lại nguồn ở đúng commit này khi index không còn phiên bản đã chốt. */
  configSha: string;
  /** Holdout (R52) là Phase 3: Phase 2 không chọn session nào chạy không memory. */
  memoryHoldout: false;
  /** `.aidev/memory.yaml` sai hay major chưa hỗ trợ (02 §3.9b): file bị bỏ qua, dùng mặc định; lý do ngắn, không trích nội dung. */
  fileIssue?: string;
}

/** Khe `memoryVersions`: phiên bản của từng nguồn đã bật (tree hash `.aidev/memory`, mốc episode, memory cá nhân). */
export type MemorySnapshotVersions = Record<string, string>;

/** Đọc `.aidev/memory.yaml`: null = không có file (mặc định); file sai / major lạ → bỏ qua kèm lý do (loại chức năng, 02 §3.9b). */
export function parseMemoryConfigFile(read: { text: string } | { skipped: string } | null): { file: MemoryConfigFile | null; issue?: string } {
  if (read === null) return { file: null };
  if ('skipped' in read) return { file: null, issue: cleanText(read.skipped, 40) };
  const { text } = read;
  if (Buffer.byteLength(text, 'utf8') > MEMORY_CONFIG_MAX_BYTES) return { file: null, issue: 'too_large' };
  let data: unknown;
  try {
    data = parse(text, { maxAliasCount: 0, logLevel: 'error' }) as unknown;
  } catch {
    return { file: null, issue: 'yaml_invalid' };
  }
  const schema = data !== null && typeof data === 'object' ? (data as { schema?: unknown }).schema : undefined;
  if (typeof schema === 'string' && schema.startsWith('aidev/memory@') && schema !== MEMORY_CONFIG_SCHEMA) {
    return { file: null, issue: `unsupported_major: ${cleanText(schema, 40)}` };
  }
  const r = MemoryConfigFileSchema.safeParse(data);
  if (!r.success) {
    const first = r.error.issues[0];
    return { file: null, issue: `invalid: ${cleanText(first?.path.join('.') || '(gốc)', 100)}` };
  }
  return { file: r.data };
}

interface Built {
  config: MemorySnapshotConfig;
  versions: MemorySnapshotVersions | null;
}

async function build(deps: MemorySnapshotDeps, scope: SnapshotScope): Promise<Built | null> {
  if (scope.projectId === null) return null;
  const p = await deps.project(scope.projectId, scope.configAt);
  if (!p) return null;
  const read = parseMemoryConfigFile(await deps.configFile(p.root, p.configSha));
  if (read.issue) deps.onError?.(new Error(`${MEMORY_CONFIG_FILE} ở ${p.configSha.slice(0, 12)} bị bỏ qua (${read.issue}), dùng cấu hình mặc định`));
  const config: MemorySnapshotConfig = { ...resolveMemoryConfig(read.file, p.settings), configSha: p.configSha, memoryHoldout: false, ...(read.issue ? { fileIssue: read.issue } : {}) };
  if (!config.enabled) return { config, versions: null };
  const ref: MemoryLoadRef = { projectId: scope.projectId, root: p.root, configSha: p.configSha };
  const { team, episodes, personal } = deps.sources;
  const on = [team, ...(config.sources.episodes ? [episodes] : []), personal];
  const versions: MemorySnapshotVersions = {};
  for (const s of on) versions[s.id] = await s.version(ref);
  return { config, versions };
}

/**
 * Hai khe memory của snapshot. Kernel gọi các khe lần lượt với cùng `scope`, nên hai khe dùng chung một lần đọc. Lỗi đọc
 * (git, DB) không chặn tạo session: ghi log và để trống cả hai khe — session chạy không memory (memory chỉ là ngữ cảnh thêm).
 */
export function memorySnapshotSlots(deps: MemorySnapshotDeps): SnapshotSlot[] {
  const runs = new WeakMap<SnapshotScope, Promise<Built | null>>();
  const once = (scope: SnapshotScope): Promise<Built | null> => {
    let r = runs.get(scope);
    if (!r) {
      r = build(deps, scope).catch((err: unknown) => {
        deps.onError?.(new Error('memory: không đọc được phiên bản / cấu hình lúc tạo session, session chạy không memory', { cause: err }));
        return null;
      });
      runs.set(scope, r);
    }
    return r;
  };
  return [
    { key: 'memoryVersions', build: async (scope) => (await once(scope))?.versions ?? null },
    { key: 'memoryConfig', build: async (scope) => (await once(scope))?.config ?? null },
  ];
}
