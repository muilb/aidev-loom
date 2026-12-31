// Nguồn workflow `user` và `project` (F05 R1, R3; 02 §3.9, §3.9b; T-05-02, T-05-19): engine-host đọc file qua `UserWorkflowSource`,
// `ProjectWorkflowSource`; ở đây kiểm, gộp built-in < user < project, giữ danh sách file bị bỏ qua, cache theo nội dung đã đọc.
import { ApiFailure, apiError, CHAT_WORKFLOW_ID, stepTextFiles, WORKFLOW_LIST_MAX, type WorkflowSkipped, type WorkflowSource } from '@aidev/contracts';
import { usesWorktree } from '@aidev/kernel';
import {
  type BuiltInCatalogDeps, type CatalogEntry, clean, invalidWorkflow, loadCatalog, notFound, type RejectedWorkflow, type SkipCause, type WorkflowCatalog, type WorkflowFile,
} from './catalog.ts';

/** File của một nguồn đã parse YAML; `skipped` = file quá lớn, YAML lỗi, không đọc được. */
export interface SourceFiles {
  files: readonly WorkflowFile[];
  skipped: readonly WorkflowSkipped[];
}

/** Dòng "bị bỏ qua" cho các file nằm ngoài `WORKFLOW_LIST_MAX` workflow đầu: chỗ nào cắt danh sách thì báo phần bị cắt bằng hàm này. Tên file đã cắt vừa khuôn của `workflow.list`. */
export function overLimitSkips(files: readonly string[]): WorkflowSkipped[] {
  return files.map((file) => ({ file: clean(file, SKIPPED_LIMITS.file), reason: 'over_limit', message: `Quá ${WORKFLOW_LIST_MAX} workflow` }));
}

/** Cổng do engine-host cài (git + parse YAML). Lỗi đọc git thì ném. */
export interface ProjectWorkflowSource {
  /** Commit cấu hình của branch base mặc định ở lần fetch gần nhất (02 §3.9, không fetch); null = project hoặc commit không còn. */
  configSha(projectId: string): Promise<string | null>;
  /** File dưới `.aidev/workflows/` ở đúng commit `sha`, không đọc working tree. */
  read(projectId: string, sha: string): Promise<SourceFiles | null>;
}

/** Thư mục workflow của người dùng ở máy này (`<AIDEV_HOME>/workflows/`). Cùng object với lần trước = nội dung chưa đổi, không kiểm lại. */
export interface UserWorkflowSource {
  read(): Promise<SourceFiles>;
}

/** Danh mục nhìn từ một project: mọi dòng (cả dòng bị che) theo thứ tự nạp, và file bị bỏ qua của người dùng, của project. */
export interface CatalogView {
  entries: CatalogEntry[];
  skipped: readonly WorkflowSkipped[];
}

export interface LayeredCatalogDeps extends Pick<BuiltInCatalogDeps, 'onInvalid' | 'onWarning'> {
  /** Nguồn `project` (F05 R1, T-05-02); vắng = chưa nối git → chỉ có built-in. */
  project?: ProjectWorkflowSource;
  /** Nguồn `user` (F05 R1, T-05-19); vắng = không có. */
  user?: UserWorkflowSource;
  /**
   * Session chạy được workflow của project không. Vắng / `false`: `effective` chỉ thấy built-in và không đọc project. Engine bật mặc
   * định (`EngineOptions.projectInSessions`, T-05-13); hộp thoại Session mới, CLI và session luôn cùng một bản.
   */
  projectInSessions?: boolean;
  /**
   * Session chạy được workflow của người dùng không. Vắng / `false`: dòng `user` chỉ có ở màn Workflows; `effective` và hộp thoại
   * Session mới bỏ qua. T-05-25 bật cùng lúc với bước xác nhận bản sửa ngoài app: bật mà chưa có bước đó là bỏ qua xác nhận.
   */
  userInSessions?: boolean;
}

export interface LayeredCatalog {
  readonly projectInSessions: boolean;
  /** `effective` của `id` có đọc nguồn project không: cờ bật, đã nối nguồn, không phải chat. */
  byCommit(id: string): boolean;
  /** `projectId` vắng = không có dòng project; `at` như `find`; `forSessions` = chỉ nguồn session chạy được. Không đọc được commit cấu hình → ném (màn Workflows báo ở nhóm project, F05 R1). */
  view(projectId?: string, at?: string, forSessions?: boolean): Promise<CatalogView>;
  /**
   * Bản mà session mới của project chạy (02 §3.9), dùng chung cho `session.create`, `workflow.get` và Xem trước. Không đọc được git
   * → ném, không trả bản built-in thay. `configSha` của kết quả là commit đã đọc; vắng = không đọc nguồn project.
   */
  effective(id: string, o: { projectId?: string | undefined; at?: string | undefined }): Promise<CatalogEntry>;
  /** `source` vắng = dòng có hiệu lực. `at`: đọc nguồn project ở đúng commit này thay vì commit cấu hình mặc định. */
  find(id: string, o: { projectId?: string | undefined; source?: WorkflowSource | undefined; at?: string | undefined }): Promise<CatalogEntry>;
}

/** Gộp theo thứ tự nạp (nguồn sau che nguồn trước); trả cả dòng bị che. Trùng `id` → mọi dòng `overridden`, chỉ dòng cuối `effective`. */
export function mergeLayers(layers: readonly (readonly CatalogEntry[])[]): CatalogEntry[] {
  const all = layers.flat();
  const last = new Map(all.map((e) => [e.workflow.id, e]));
  const count = new Map<string, number>();
  for (const e of all) count.set(e.workflow.id, (count.get(e.workflow.id) ?? 0) + 1);
  return all.map((e) => ({ ...e, overridden: (count.get(e.workflow.id) ?? 0) > 1, effective: last.get(e.workflow.id) === e }));
}

/** Các workflow của người dùng trỏ tới file `file` (`prompt_file`, `criteria_file`); có file workflow không đọc được thì không biết chắc → null. */
export function promptUsers(view: CatalogView, file: string): string[] | null {
  const key = (p: string) => p.replaceAll('\\', '/').toLowerCase();
  if (view.skipped.some((s) => s.source === 'user')) return null;
  return view.entries.filter((e) => e.source === 'user' && stepTextFiles(e.workflow).some((f) => key(f.path) === key(file))).map((e) => e.workflow.id);
}

/** Trần của `skipped`, không vượt schema của `workflow.list`: tên file do repo đặt, dài quá thì cắt chứ không làm hỏng output. */
export const SKIPPED_LIMITS = { items: 500, file: 1024, message: 300 } as const;
/** Mỗi project thường có một commit cấu hình; thừa vài mục cho Xem trước ở base khác. */
const CACHE_MAX = 16;

interface Loaded {
  entries: CatalogEntry[];
  rejected: ReadonlyMap<string, RejectedWorkflow>;
  skipped: WorkflowSkipped[];
}

export const noConfigCommit = () =>
  new ApiFailure(apiError('not_found', 'Không đọc được commit cấu hình của project (02 §3.9)', { reason: 'config_commit_not_found' }));

const NONE: Loaded = { entries: [], rejected: new Map(), skipped: [] };

function load(raw: SourceFiles, source: 'user' | 'project', deps: Pick<BuiltInCatalogDeps, 'onInvalid' | 'onWarning'>): Loaded {
  const rejected = new Map<string, RejectedWorkflow>();
  const skipped: WorkflowSkipped[] = [];
  const skip = (file: string, cause: SkipCause, message: string) => {
    const s = { ...cause, ...(source === 'user' ? { source } : {}), file: clean(file, SKIPPED_LIMITS.file), message: clean(message, SKIPPED_LIMITS.message) };
    // Quá trần thì thôi cả log: repo có hàng nghìn file `.yml` không được làm log dài theo.
    if (skipped.length >= SKIPPED_LIMITS.items) return;
    skipped.push(s);
    deps.onInvalid?.(s.file, s.message);
  };
  // File không được đọc xếp sau cùng, để không đẩy file hỏng thật ra ngoài trần.
  const unread = (s: WorkflowSkipped) => s.reason === 'yml_extension' || s.reason === 'over_limit';
  for (const { file, message, ...cause } of raw.skipped.filter((s) => !unread(s))) skip(file, cause, message);
  const entries = loadCatalog(raw.files, (file, message, { cause, rejected: bad }) => {
    if (bad) rejected.set(bad.id, bad);
    skip(file, cause, message);
  }, deps.onWarning, source);
  for (const { file, message, ...cause } of raw.skipped.filter(unread)) skip(file, cause, message);
  return { entries: [...entries.values()], rejected, skipped };
}

/** Danh mục nhiều nguồn trên danh mục built-in `base`; `deps.project` vắng → chỉ built-in. */
export function createLayeredCatalog(base: WorkflowCatalog, deps: LayeredCatalogDeps): LayeredCatalog {
  const cache = new Map<string, Promise<Loaded>>();
  const project = async (projectId: string, at?: string): Promise<Loaded> => {
    const source = deps.project;
    if (!source) return NONE;
    const sha = at ?? (await source.configSha(projectId));
    if (sha === null) throw noConfigCommit();
    const key = `${projectId}\n${sha}`;
    const hit = cache.get(key);
    if (hit) return hit;
    const fresh = source.read(projectId, sha).then((raw) => {
      if (!raw) throw noConfigCommit();
      const p = load(raw, 'project', deps);
      return { ...p, entries: p.entries.map((e) => ({ ...e, configSha: sha })) };
    });
    cache.set(key, fresh);
    // Lỗi đọc không giữ lại: lần gọi sau đọc lại.
    fresh.catch(() => cache.delete(key));
    for (const old of [...cache.keys()].slice(0, -CACHE_MAX)) cache.delete(old);
    return fresh;
  };
  let last: { raw: SourceFiles; loaded: Loaded } | undefined;
  const user = async (): Promise<Loaded> => {
    const raw = await deps.user?.read();
    if (!raw) return NONE;
    if (last?.raw !== raw) last = { raw, loaded: load(raw, 'user', deps) };
    return last.loaded;
  };
  const userInSessions = deps.userInSessions === true;
  /** Bản ở máy này mà session dùng khi project không có: của người dùng (khi đã bật), không thì built-in. */
  const local = async (id: string): Promise<CatalogEntry | undefined> =>
    (userInSessions && id !== CHAT_WORKFLOW_ID ? (await user()).entries.find((x) => x.workflow.id === id) : undefined) ?? base.list().find((x) => x.workflow.id === id);
  const find: LayeredCatalog['find'] = async (id, { projectId, source, at }) => {
    if (source === 'user' || (source !== 'built-in' && projectId !== undefined)) {
      const p = source === 'user' ? await user() : await project(projectId ?? '', at);
      const e = p.entries.find((x) => x.workflow.id === id);
      if (e) return e;
      const bad = source !== undefined ? p.rejected.get(id) : undefined;
      if (bad) throw invalidWorkflow(bad);
    }
    if (source === 'project' || source === 'user') throw notFound(id);
    return (source === undefined ? await local(id) : undefined) ?? base.get(id);
  };
  const byCommit = (id: string) => deps.projectInSessions === true && deps.project !== undefined && id !== CHAT_WORKFLOW_ID;
  return {
    projectInSessions: deps.projectInSessions === true,
    byCommit,
    find,
    async view(projectId, at, forSessions) {
      const builtIn = base.list();
      const u = forSessions && !userInSessions ? NONE : await user();
      const p = projectId === undefined ? NONE : await project(projectId, at);
      return { entries: mergeLayers([builtIn, u.entries, p.entries]), skipped: [...u.skipped, ...p.skipped].slice(0, SKIPPED_LIMITS.items) };
    },
    async effective(id, { projectId, at }) {
      if (projectId === undefined || !deps.project || !byCommit(id)) return (await local(id)) ?? base.get(id);
      const sha = at ?? (await deps.project.configSha(projectId));
      if (sha !== null) return { ...(await find(id, { projectId, at: sha })), configSha: sha };
      // Chưa có commit cấu hình ở máy (chưa fetch lần nào): workflow có worktree sẽ fetch và được tra lại ở base đã chốt.
      const e = await local(id);
      if (!e || !usesWorktree(e.workflow)) throw noConfigCommit();
      return e;
    },
  };
}
