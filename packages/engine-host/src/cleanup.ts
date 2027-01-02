// Cổng dọn dẹp của `service-project` (F10 R9, T-10-13) nối bằng `adapters/git`: namespace như tiền kiểm (R1), đo dung
// lượng worktree, gỡ worktree / liệt kê / xoá branch remote qua workspace dùng chung (cùng `RepoMutex`, INV-19).
import fs from 'node:fs';
import { type GhClient, type GitClient, type GitWorkspace, dirSize, ghLogin, halfWorktreesIn, isForgotten, resolveNamespace } from '@aidev/adapter-git';
import type { CleanupPort } from '@aidev/service-project';
import { cleanupOriginExpect, type ProjectOrigin } from './origin-expect.ts';

export interface CleanupDeps {
  git: GitClient;
  /** `<AIDEV_HOME>/worktrees`; vắng → không liệt kê thư mục tạo dở. */
  worktreesDir?: string | undefined;
  workspace: Pick<GitWorkspace, 'removeWorktree' | 'removeHalfWorktree' | 'dropPrHeads' | 'listRemoteBranches' | 'deleteRemoteBranches'>;
  /** `gh` để lấy login làm namespace, hỏi lại mỗi lần vì kết quả quyết định branch nào xoá được; vắng → bỏ qua bước đó (R1). Trạng thái PR đọc bằng `gh` của workspace. */
  gh?: GhClient | null;
  /** Commit của PR còn session cần (`prHeadsInUse`). */
  prHeads: () => ReadonlySet<string>;
  onError?: ((err: unknown) => void) | undefined;
  /** So ảnh chụp cấu hình git còn chờ của worktree trước khi chạy git trên đó (`EngineWorktreePort.beforeGit`). */
  beforeGit?: ((at: string) => Promise<void>) | undefined;
  /** Địa chỉ `origin` project đã ghi nhận, theo thư mục repo, để kiểm trước khi xoá branch trên remote (F10 R5, R9); vắng → không kiểm. */
  projectOrigin?: ((repo: string) => ProjectOrigin | null) | undefined;
}

export function cleanupPort(d: CleanupDeps): CleanupPort {
  /** Worktree đã gỡ xong; ref chưa bỏ được thì lần dọn sau bỏ. */
  const sweep = async (repo: string) => {
    try {
      await d.workspace.dropPrHeads({ repo, keep: d.prHeads() });
    } catch (err) {
      d.onError?.(err);
    }
  };
  const halves = (repo: string) => (d.worktreesDir === undefined ? [] : halfWorktreesIn(d.worktreesDir, repo));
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
      await sweep(req.repo);
    },
    // Lần gỡ trước xoá xong thư mục rồi lỗi ở bước git thì vẫn liệt kê, để còn gỡ nốt được.
    async listHalfWorktrees({ repo }) {
      const all = halves(repo);
      const over = await Promise.all(all.map(async (h) => !fs.existsSync(h.path) && (await isForgotten(d.git, h))));
      return all.filter((_, i) => !over[i]);
    },
    async removeHalfWorktree({ repo, path, idle }) {
      const half = halves(repo).find((h) => h.path === path);
      // Vừa có lần chạy lại dọn xong hoặc nhận lại thư mục này.
      return half ? d.workspace.removeHalfWorktree(half, idle) : { state: 'busy' };
    },
    listRemoteBranches: (req) => d.workspace.listRemoteBranches(req),
    deleteRemoteBranches: (req) => {
      const project = d.projectOrigin?.(req.repo);
      return d.workspace.deleteRemoteBranches({ ...req, expectOrigin: project ? cleanupOriginExpect(project) : undefined });
    },
  };
}
