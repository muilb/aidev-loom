// Nguồn workflow `project` (F05 R1, R3; 02 §3.9, §3.9b; T-05-02): engine-host đọc `.aidev/workflows/` ở commit cấu hình qua
// `ProjectWorkflowSource`; ở đây kiểm, gộp với built-in, giữ danh sách file bị bỏ qua, cache theo (projectId, configSha).
import { ApiFailure, apiError, type WorkflowSource } from '@aidev/contracts';
import {
  type BuiltInCatalogDeps, type CatalogEntry, invalidWorkflow, loadCatalog, notFound, type RejectedWorkflow, type SkipReason, type WorkflowCatalog, type WorkflowFile,
} from './catalog.ts';

/**
 * File `.aidev/workflows/` bị bỏ qua, đúng dạng `skipped` của `workflow.list` (T-05-08). `file`, `message` có chữ của repo (đã
 * bỏ ký tự điều khiển, cắt ngắn): chỉ là dữ liệu.
 */
export interface SkippedWorkflow {
  file: string;
  reason: SkipReason;
  message: string;
}

/** Cổng do engine-host cài (git + parse YAML). Lỗi đọc git thì ném. */
export interface ProjectWorkflowSource {
  /** Commit cấu hình của branch base mặc định ở lần fetch gần nhất (02 §3.9, không fetch); null = project hoặc commit không còn. */
  configSha(projectId: string): Promise<string | null>;
  /** File dưới `.aidev/workflows/` ở đúng commit `sha`, không đọc working tree; `skipped` = file quá lớn, YAML lỗi. */
  read(projectId: string, sha: string): Promise<{ files: readonly WorkflowFile[]; skipped: readonly SkippedWorkflow[] } | null>;
}

/** Danh mục nhìn từ một project: mọi dòng (cả dòng bị che) theo thứ tự nạp, và file bị bỏ qua của project. */
export interface CatalogView {
  entries: CatalogEntry[];
  skipped: readonly SkippedWorkflow[];
}

export interface LayeredCatalog {
  /** `projectId` vắng = chỉ built-in. Không đọc được commit cấu hình → ném (màn Workflows báo ở nhóm project, F05 R1). */
  view(projectId?: string): Promise<CatalogView>;
  /** `source` vắng = dòng có hiệu lực. `at`: đọc nguồn project ở đúng commit này thay vì commit cấu hình mặc định. */
  find(id: string, o: { projectId?: string | undefined; source?: WorkflowSource | undefined; at?: string }): Promise<CatalogEntry>;
}

/** Gộp theo thứ tự nạp (nguồn sau che nguồn trước); trả cả dòng bị che. Trùng `id` → mọi dòng `overridden`, chỉ dòng cuối `effective`. */
export function mergeLayers(layers: readonly (readonly CatalogEntry[])[]): CatalogEntry[] {
  const all = layers.flat();
  const last = new Map(all.map((e) => [e.workflow.id, e]));
  const count = new Map<string, number>();
  for (const e of all) count.set(e.workflow.id, (count.get(e.workflow.id) ?? 0) + 1);
  return all.map((e) => ({ ...e, overridden: (count.get(e.workflow.id) ?? 0) > 1, effective: last.get(e.workflow.id) === e }));
}

export const SKIPPED_LIMITS = { items: 500, file: 1024, message: 300 } as const;
/** Mỗi project thường có một commit cấu hình; thừa vài mục cho Xem trước ở base khác. */
const CACHE_MAX = 16;

const clean = (s: string, max: number) => s.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ').slice(0, max);

interface Loaded {
  entries: CatalogEntry[];
  rejected: ReadonlyMap<string, RejectedWorkflow>;
  skipped: SkippedWorkflow[];
}

const noConfigCommit = () =>
  new ApiFailure(apiError('not_found', 'Không đọc được commit cấu hình của project (02 §3.9)', { reason: 'config_commit_not_found' }));

async function load(source: ProjectWorkflowSource, projectId: string, sha: string, deps: Pick<BuiltInCatalogDeps, 'onInvalid' | 'onWarning'>): Promise<Loaded> {
  const raw = await source.read(projectId, sha);
  if (!raw) throw noConfigCommit();
  const rejected = new Map<string, RejectedWorkflow>();
  const skipped: SkippedWorkflow[] = [];
  const skip = (file: string, reason: SkipReason, message: string) => {
    const s = { file: clean(file, SKIPPED_LIMITS.file), reason, message: clean(message, SKIPPED_LIMITS.message) };
    if (skipped.length < SKIPPED_LIMITS.items) skipped.push(s);
    deps.onInvalid?.(s.file, s.message);
  };
  for (const s of raw.skipped) skip(s.file, s.reason, s.message);
  const entries = loadCatalog(raw.files, (file, message, { code, rejected: bad }) => {
    if (bad) rejected.set(bad.id, bad);
    skip(file, code, message);
  }, deps.onWarning, 'project');
  return { entries: [...entries.values()].map((e) => ({ ...e, configSha: sha })), rejected, skipped };
}

/** Danh mục nhiều nguồn trên danh mục built-in `base`; `deps.project` vắng → chỉ built-in. */
export function createLayeredCatalog(base: WorkflowCatalog, deps: Pick<BuiltInCatalogDeps, 'onInvalid' | 'onWarning'> & { project?: ProjectWorkflowSource }): LayeredCatalog {
  const cache = new Map<string, Promise<Loaded>>();
  const project = async (projectId: string, at?: string): Promise<Loaded> => {
    const source = deps.project;
    if (!source) return { entries: [], rejected: new Map(), skipped: [] };
    const sha = at ?? (await source.configSha(projectId));
    if (sha === null) throw noConfigCommit();
    const key = `${projectId}\n${sha}`;
    const hit = cache.get(key);
    if (hit) return hit;
    const fresh = load(source, projectId, sha, deps);
    cache.set(key, fresh);
    // Lỗi đọc không giữ lại: lần gọi sau đọc lại.
    fresh.catch(() => cache.delete(key));
    for (const old of [...cache.keys()].slice(0, -CACHE_MAX)) cache.delete(old);
    return fresh;
  };
  return {
    async view(projectId) {
      const builtIn = base.list();
      if (projectId === undefined) return { entries: builtIn, skipped: [] };
      const p = await project(projectId);
      return { entries: mergeLayers([builtIn, p.entries]), skipped: p.skipped };
    },
    async find(id, { projectId, source, at }) {
      if (source === 'user') throw notFound(id);
      if (source !== 'built-in' && projectId !== undefined) {
        const p = await project(projectId, at);
        const e = p.entries.find((x) => x.workflow.id === id);
        if (e) return e;
        const bad = source === 'project' ? p.rejected.get(id) : undefined;
        if (bad) throw invalidWorkflow(bad);
      }
      if (source === 'project') throw notFound(id);
      return base.get(id);
    },
  };
}
