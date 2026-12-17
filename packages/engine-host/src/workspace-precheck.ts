// Cổng tiền kiểm workspace của `service-project` (T-10-08) nối bằng `adapters/git`: namespace (R1), chốt base qua
// `resolveBase` của workspace dùng chung (gộp fetch 60 s cần một bộ resolve cho cả engine, R1c), LFS / submodule ở commit
// base và `git lfs` trên máy (R1e). Lỗi chốt base của adapter (`fetch_failed`, `git_failed`) → `base_unavailable`.
import { type GhClient, type GitClient, type GitWorkspace, WorkspaceError, hasSubmodulesAt, lfsAvailable, lfsRequiredAt, resolveNamespace } from '@aidev/adapter-git';
import type { WorkspacePrecheckPort } from '@aidev/service-project';

export interface WorkspacePrecheckDeps {
  git: GitClient;
  workspace: Pick<GitWorkspace, 'resolveBase'>;
  /** `gh` để lấy login làm namespace; vắng → bỏ qua bước đó (R1). */
  gh?: GhClient | null;
}

const BASE_ERRORS: ReadonlySet<string> = new Set(['fetch_failed', 'git_failed']);

export function workspacePrecheckPort(d: WorkspacePrecheckDeps): WorkspacePrecheckPort {
  return {
    async namespace({ repo, configured }) {
      return (await resolveNamespace(d.git, { repo, configured, gh: d.gh ?? null }))?.user ?? null;
    },
    async resolveBase({ repo, baseBranch, mode }) {
      try {
        const r = await d.workspace.resolveBase({ repo, baseBranch, mode });
        return { baseSha: r.baseSha, baseRef: r.baseRef, stale: r.stale, ...(r.fetchedAt !== undefined ? { fetchedAt: r.fetchedAt } : {}) };
      } catch (err) {
        if (err instanceof WorkspaceError && BASE_ERRORS.has(err.reason)) return { error: 'base_unavailable', message: err.message };
        throw err;
      }
    },
    async baseFeatures({ repo, sha }) {
      const [lfs, submodules] = await Promise.all([lfsRequiredAt(d.git, repo, sha), hasSubmodulesAt(d.git, repo, sha)]);
      return { lfs, submodules };
    },
    lfsAvailable: (repo) => lfsAvailable(d.git, repo),
  };
}
