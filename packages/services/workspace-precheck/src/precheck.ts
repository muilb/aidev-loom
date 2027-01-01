// Tiền kiểm F10 khi tạo session (T-10-08): namespace `<user>`, chốt base theo Q-F10-1 (fetch có
// gộp rồi chốt `baseSha` lúc tạo session; base = commit cấu hình, 02 §3.9), `git lfs` khi commit base dùng LFS (R1e).
// Fetch được base mặc định của project → ghi lại như `project.fetch` để badge và commit cấu hình ngoài session theo kịp,
// rồi cổng đọc lại tập lệnh (tin cậy lại, F12 R2b) ở đúng commit đã chốt.
import { ApiFailure, apiError, type BaseMode, type SessionBase, type SessionCreateBlockReason, type WorkspacePin } from '@aidev/contracts';
import type { KernelServices, ProjectGatePinned, SessionBasePin } from '@aidev/kernel';

/** Phần của bản ghi project mà tiền kiểm đọc. */
export interface PrecheckProject {
  id: string;
  path: string;
  meta: { remote: string | null; baseBranch: string | null; settings: { namespace: string | null; sparse: readonly string[] | null } };
}

/** Nơi ghi mốc fetch của project; bên gọi đọc lại bản ghi trong transaction rồi mới ghi. */
export interface FetchMarks {
  patch(projectId: string, marks: () => { fetchFailedAt: number | null; lastFetchAt?: number; fetchedBase?: string }): unknown;
}

/** Base đã chốt (F10 R1, R1c): kết quả `resolveBase` của adapter. */
export interface PinnedBase {
  baseSha: string;
  /** `origin/<b>` (sau fetch) hoặc `<b>` (base local). */
  baseRef: string;
  /** Lần fetch thành công gần nhất của (repo, base); vắng khi base local. */
  fetchedAt?: number;
  /** Fetch lần này lỗi, dùng `origin/<b>` đã có (R1c). */
  stale: boolean;
  /** Băm địa chỉ `origin` lúc này (R6e); vắng khi repo không có `origin`. */
  originHash?: string;
}

/** Lỗi chốt base: chưa từng fetch được `origin/<b>` (R1c), không có branch local, tên branch sai. */
export interface BaseUnavailable {
  error: 'base_unavailable';
  message: string;
}

/** Branch tên `aidev` hoặc `aidev/<user>`, làm git không có được branch nào bên dưới. */
export interface NamespaceTaken {
  branch: string;
  /** Chỉ có trên `origin`: tạo branch được nhưng không đẩy được. */
  remote: boolean;
}

/** Namespace của project và branch đang chiếm chỗ của nó. */
export interface NamespaceCheck {
  user: string | null;
  taken: NamespaceTaken | null;
}

/**
 * Cổng git cho tiền kiểm; `engine-host` nối bằng `adapters/git` (`resolveNamespace`, `createBaseResolver`, đọc
 * `.gitattributes` / `.gitmodules` ở commit base). Lỗi của adapter đổi thành {@link BaseUnavailable} ở chỗ nối.
 */
export interface WorkspacePrecheckPort {
  /** Namespace `<user>` (R1): `configured` (F12 R3c) → login `gh` → phần trước `@` của `user.email`; null = không xác định. */
  namespace(req: { repo: string; configured: string | null }): Promise<string | null>;
  /** Branch chiếm chỗ của `aidev/<user>/…` (R1); null = không có, hoặc không đọc kịp `origin`. */
  namespaceTaken(req: { repo: string; user: string }): Promise<NamespaceTaken | null>;
  /** Fetch (gộp 60 s) rồi chốt base; `local` hoặc repo không có `origin` → HEAD của branch local (R1); fork → commit nguồn (R8). */
  resolveBase(req: { repo: string; baseBranch: string; mode: BaseMode }): Promise<PinnedBase | BaseUnavailable>;
  /** Tải commit của một PR rồi tìm điểm rẽ khỏi branch nó nhắm tới (R18); `moved`: PR đã có commit khác. */
  prHead(req: { repo: string; number: number; headSha: string; targetBranch: string }): Promise<{ baseSha: string } | { moved: true } | BaseUnavailable>;
  /** Bản ghi worktree bị ghi dở mà app không tự gỡ được; còn nó thì git lỗi với cả repo (R1b). `recent`: có thể git khác đang tạo. null = không có. */
  brokenRecord(repo: string): Promise<{ dir: string; recent: boolean } | null>;
  /** Commit base có `filter=lfs` trong `.gitattributes` / có `.gitmodules` (R1e). */
  baseFeatures(req: { repo: string; sha: string }): Promise<{ lfs: boolean; submodules: boolean }>;
  /** `git lfs` có trên máy. */
  lfsAvailable(repo: string): Promise<boolean>;
}

/** Lý do chặn của tiền kiểm (`SESSION_CREATE_BLOCK_REASONS`, #275): đứng trước `trust_required`. */
type WorkspaceBlockReason = Extract<SessionCreateBlockReason, 'namespace_missing' | 'namespace_taken' | 'lfs_missing' | 'base_unavailable'>;

export const block = (reason: WorkspaceBlockReason, message: string, details: Record<string, string | boolean | null> = {}) =>
  new ApiFailure(apiError('validation_failed', message, { reason, details }));

const brokenDetails = (r: { dir: string; recent: boolean } | null): Record<string, string | boolean> => (r === null ? {} : { brokenWorktree: r.dir, brokenRecent: r.recent });

/** Chốt commit base của session sắp tạo (không có base thì không đọc được cấu hình nào). Chỉ đọc git và ghi khoá fetch của project. */
export async function pinBase(
  services: Pick<KernelServices, 'db' | 'now'>,
  store: FetchMarks,
  port: WorkspacePrecheckPort,
  row: PrecheckProject,
  base: SessionBase | undefined,
  /** Fork (F10 R8, T-10-12): base = commit nguồn, không fetch. */
  forkSha?: string,
): Promise<ProjectGatePinned> {
  const baseBranch = base?.branch ?? row.meta.baseBranch;
  if (baseBranch === null) {
    return { blocked: block('base_unavailable', 'Project chưa có branch base', { baseBranch: null }) };
  }
  const mode: BaseMode = forkSha !== undefined ? { forkSha } : (base?.kind ?? 'remote');
  const resolved = await port.resolveBase({ repo: row.path, baseBranch, mode });
  if ('error' in resolved) {
    return { blocked: block('base_unavailable', resolved.message, { baseBranch, ...brokenDetails(await port.brokenRecord(row.path)) }) };
  }
  // Base mặc định của project, theo remote: ghi kết quả fetch như `project.fetch` (badge "base có thể cũ", commit cấu hình
  // ngoài session). Chỉ ghi khoá fetch trên dòng đọc lại trong transaction, giữ thay đổi xen giữa.
  const projectBase = mode === 'remote' && row.meta.remote !== null && baseBranch === row.meta.baseBranch && resolved.baseRef === `origin/${baseBranch}`;
  if (projectBase) {
    const now = services.now();
    const patch = resolved.stale
      ? { fetchFailedAt: now }
      : { lastFetchAt: resolved.fetchedAt ?? now, fetchedBase: baseBranch, fetchFailedAt: null };
    services.db.tx(() => store.patch(row.id, () => patch));
  }
  const { baseSha, baseRef, fetchedAt, stale, originHash } = resolved;
  return { blocked: null, pin: { baseSha, baseBranch, baseRef, ...(fetchedAt !== undefined ? { fetchedAt } : {}), ...(stale ? { fetchStale: true as const } : {}), projectBase, ...(originHash !== undefined ? { originHash } : {}) } };
}

/** Đọc namespace; không phụ thuộc commit base nên bên gọi chạy cùng lúc với {@link pinBase}, để hỏi `origin` không cộng thêm thời gian chờ. */
export async function readNamespace(port: WorkspacePrecheckPort, row: PrecheckProject): Promise<NamespaceCheck> {
  const user = await port.namespace({ repo: row.path, configured: row.meta.settings.namespace });
  return { user, taken: user === null ? null : await port.namespaceTaken({ repo: row.path, user }) };
}

/** Phần chỉ session có worktree cần, ở base đã chốt: namespace rồi `git lfs`. Không tạo gì trên đĩa. */
export async function checkWorkspace(
  port: WorkspacePrecheckPort, row: PrecheckProject, pin: SessionBasePin, namespace: Promise<NamespaceCheck> = readNamespace(port, row),
): Promise<ProjectGatePinned<WorkspacePin>> {
  const { sparse } = row.meta.settings;
  const { user, taken } = await namespace;
  if (user === null) {
    return { blocked: block('namespace_missing', 'Không xác định được namespace cho tên branch (đặt ở Projects › Tổng quan)') };
  }
  if (taken !== null) {
    const what = taken.remote ? `Remote có branch tên "${taken.branch}" nên không đẩy được` : `Repo có branch tên "${taken.branch}" nên git không tạo được`;
    return { blocked: block('namespace_taken', `${what} branch aidev/${user}/… Đổi tên branch đó rồi thử lại.`, { ...taken }) };
  }
  const broken = await port.brokenRecord(row.path);
  if (broken !== null) {
    return { blocked: block('base_unavailable', 'Git không tạo được worktree vì trong repo có bản ghi worktree ghi dở', { baseBranch: pin.baseBranch, ...brokenDetails(broken) }) };
  }
  // Submodule và file LFS của một PR không tải (R18).
  const features = pin.fromPr ? { lfs: false, submodules: false } : await port.baseFeatures({ repo: row.path, sha: pin.baseSha });
  if (features.lfs && !(await port.lfsAvailable(row.path))) {
    return { blocked: block('lfs_missing', 'Commit base dùng Git LFS mà máy chưa có git lfs', { baseSha: pin.baseSha }) };
  }
  return { blocked: null, pin: { ...pin, user, lfs: features.lfs, submodules: features.submodules, ...(sparse !== null ? { sparse: [...sparse] } : {}) } };
}
