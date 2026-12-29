// Cổng dọn dẹp của `service-project` (F10 R9, T-10-13) nối bằng `adapters/git`: namespace như tiền kiểm (R1), đo dung
// lượng worktree, gỡ worktree / liệt kê / xoá branch remote qua workspace dùng chung (cùng `RepoMutex`, INV-19).
import fs from 'node:fs';
import { type GhClient, type GitClient, type GitWorkspace, dirSize, ghLogin, resolveNamespace } from '@aidev/adapter-git';
import type { CleanupPort } from '@aidev/service-project';

export interface CleanupDeps {
  git: GitClient;
  workspace: Pick<GitWorkspace, 'removeWorktree' | 'listRemoteBranches' | 'deleteRemoteBranches'>;
  /** `gh` để lấy login làm namespace, hỏi lại mỗi lần vì kết quả quyết định branch nào xoá được; vắng → bỏ qua bước đó (R1). Trạng thái PR đọc bằng `gh` của workspace. */
  gh?: GhClient | null;
  /** So ảnh chụp cấu hình git còn chờ của worktree trước khi chạy git trên đó (`EngineWorktreePort.beforeGit`). */
  beforeGit?: ((at: string) => Promise<void>) | undefined;
}

export function cleanupPort(d: CleanupDeps): CleanupPort {
  return {
    async namespace({ repo, configured }) {
      const { gh } = d;
      return (await resolveNamespace(d.git, { repo, configured, login: gh ? (cwd) => ghLogin(gh, cwd) : null }))?.user ?? null;
    },
    async worktreeSize(path) {
      if (!fs.existsSync(path)) return { exists: false, sizeBytes: null };
      try {
        return { exists: true, sizeBytes: await dirSize(path) };
      } catch {
        return { exists: true, sizeBytes: null };
      }
    },
    async removeWorktree(req) {
      await d.beforeGit?.(req.path);
      await d.workspace.removeWorktree(req);
    },
    listRemoteBranches: (req) => d.workspace.listRemoteBranches(req),
    deleteRemoteBranches: (req) => d.workspace.deleteRemoteBranches(req),
  };
}
