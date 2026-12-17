// Tiền kiểm F10 khi tạo session (T-10-08, phần `service-project`): namespace `<user>`, chốt base theo Q-F10-1 (fetch có
// gộp rồi chốt `baseSha` lúc tạo session; base = commit cấu hình, 02 §3.9), `git lfs` khi commit base dùng LFS (R1e).
// Fetch được base mặc định của project → ghi lại như `project.fetch` để badge và commit cấu hình ngoài session theo kịp,
// rồi cổng đọc lại tập lệnh (tin cậy lại, F12 R2b) ở đúng commit đã chốt.
import { ApiFailure, apiError, type SessionBase } from '@aidev/contracts';
import type { KernelServices } from '@aidev/kernel';
import type { ProjectRow, ProjectStore } from './store.ts';

/** Base đã chốt (F10 R1, R1c): kết quả `resolveBase` của adapter. */
export interface PinnedBase {
  baseSha: string;
  /** `origin/<b>` (sau fetch) hoặc `<b>` (base local). */
  baseRef: string;
  /** Lần fetch thành công gần nhất của (repo, base); vắng khi base local. */
  fetchedAt?: number;
  /** Fetch lần này lỗi, dùng `origin/<b>` đã có (R1c). */
  stale: boolean;
}

/** Lỗi chốt base: chưa từng fetch được `origin/<b>` (R1c), không có branch local, tên branch sai. */
export interface BaseUnavailable {
  error: 'base_unavailable';
  message: string;
}

/**
 * Cổng git cho tiền kiểm; `engine-host` nối bằng `adapters/git` (`resolveNamespace`, `createBaseResolver`, đọc
 * `.gitattributes` / `.gitmodules` ở commit base). Lỗi của adapter đổi thành {@link BaseUnavailable} ở chỗ nối.
 */
export interface WorkspacePrecheckPort {
  /** Namespace `<user>` (R1): `configured` (F12 R3c) → login `gh` → phần trước `@` của `user.email`; null = không xác định. */
  namespace(req: { repo: string; configured: string | null }): Promise<string | null>;
  /** Fetch (gộp 60 s) rồi chốt base; `local` hoặc repo không có `origin` → HEAD của branch local (R1). */
  resolveBase(req: { repo: string; baseBranch: string; mode: 'remote' | 'local' }): Promise<PinnedBase | BaseUnavailable>;
  /** Commit base có `filter=lfs` trong `.gitattributes` / có `.gitmodules` (R1e). */
  baseFeatures(req: { repo: string; sha: string }): Promise<{ lfs: boolean; submodules: boolean }>;
  /** `git lfs` có trên máy. */
  lfsAvailable(repo: string): Promise<boolean>;
}

/**
 * Phần workspace chốt lúc tạo session, dùng khi tạo worktree lúc `running` lần đầu (F10 R1). Chỗ lưu giữa hai lúc đó
 * chờ chốt (đề xuất `WorkspacePinSchema` trong contracts); các trường theo `WorkspaceInfo` (F10 §6).
 */
export interface WorkspacePin {
  user: string;
  baseSha: string;
  baseBranch: string;
  baseRef: string;
  fetchedAt?: number;
  fetchStale?: true;
  lfs: boolean;
  submodules: boolean;
  sparse?: string[];
  /** Commit cấu hình là base mặc định của project, vừa fetch → trạng thái tin cậy của project đọc ở chính commit này. */
  projectBase: boolean;
}

/** Lý do chặn mới của tiền kiểm (chờ thêm vào `SESSION_CREATE_BLOCK_REASONS` bằng PR contracts). */
export type WorkspaceBlockReason = 'namespace_missing' | 'lfs_missing' | 'base_unavailable';

const block = (reason: WorkspaceBlockReason, message: string, details: Record<string, string | null> = {}) =>
  new ApiFailure(apiError('validation_failed', message, { reason, details }));

/**
 * Tiền kiểm workspace của một session sắp tạo. Thứ tự: chốt base (không có base thì không đọc được cấu hình nào) →
 * namespace → `git lfs`. Chỉ đọc git và ghi khoá fetch của project; không tạo gì trên đĩa.
 */
export async function precheckWorkspace(
  services: Pick<KernelServices, 'db' | 'now'>,
  store: ProjectStore,
  port: WorkspacePrecheckPort,
  row: ProjectRow,
  base: SessionBase | undefined,
): Promise<{ ok: true; pin: WorkspacePin; row: ProjectRow } | { ok: false; failure: ApiFailure }> {
  const baseBranch = base?.branch ?? row.meta.baseBranch;
  if (baseBranch === null) {
    return { ok: false, failure: block('base_unavailable', 'Project chưa có branch base', { baseBranch: null }) };
  }
  const mode = base?.kind ?? 'remote';
  const resolved = await port.resolveBase({ repo: row.path, baseBranch, mode });
  if ('error' in resolved) {
    return { ok: false, failure: block('base_unavailable', resolved.message, { baseBranch }) };
  }
  // Base mặc định của project, theo remote: ghi kết quả fetch như `project.fetch` (badge "base có thể cũ", commit cấu hình
  // ngoài session). Chỉ ghi khoá fetch trên dòng đọc lại trong transaction, giữ thay đổi xen giữa.
  const projectBase = mode === 'remote' && row.meta.remote !== null && baseBranch === row.meta.baseBranch && resolved.baseRef === `origin/${baseBranch}`;
  let next = row;
  if (projectBase) {
    const now = services.now();
    const patch = resolved.stale
      ? { fetchFailedAt: now }
      : { lastFetchAt: resolved.fetchedAt ?? now, fetchedBase: baseBranch, fetchFailedAt: null };
    next = services.db.tx(() => store.patch(row.id, () => patch)) ?? row;
  }
  const user = await port.namespace({ repo: row.path, configured: row.meta.settings.namespace });
  if (user === null) {
    return { ok: false, failure: block('namespace_missing', 'Không xác định được namespace cho tên branch (đặt ở Projects › Tổng quan)') };
  }
  const features = await port.baseFeatures({ repo: row.path, sha: resolved.baseSha });
  if (features.lfs && !(await port.lfsAvailable(row.path))) {
    return { ok: false, failure: block('lfs_missing', 'Commit base dùng Git LFS mà máy chưa có git lfs', { baseSha: resolved.baseSha }) };
  }
  const sparse = next.meta.settings.sparse;
  const pin: WorkspacePin = {
    user,
    baseSha: resolved.baseSha,
    baseBranch,
    baseRef: resolved.baseRef,
    ...(resolved.fetchedAt !== undefined ? { fetchedAt: resolved.fetchedAt } : {}),
    ...(resolved.stale ? { fetchStale: true as const } : {}),
    lfs: features.lfs,
    submodules: features.submodules,
    ...(sparse !== null ? { sparse: [...sparse] } : {}),
    projectBase,
  };
  return { ok: true, pin, row: next };
}
