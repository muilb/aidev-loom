// Cổng tiền kiểm workspace của `service-project` (T-10-08) nối bằng `adapters/git`: namespace (R1), chốt base qua
// `resolveBase` của workspace dùng chung (gộp fetch 60 s cần một bộ resolve cho cả engine, R1c), LFS / submodule ở commit
// base và `git lfs` trên máy (R1e). Lỗi chốt base của adapter (`fetch_failed`, `git_failed`) → `base_unavailable`.
import { type GhLoginReader, type GitClient, type GitWorkspace, WorkspaceError, hasSubmodulesAt, lfsAvailable, lfsRequiredAt, namespaceTaken, originHash, readOrigin, resolveNamespace } from '@aidev/adapter-git';
import type { BaseUnavailable, WorkspacePrecheckPort } from '@aidev/service-project';

export interface WorkspacePrecheckDeps {
  git: GitClient;
  workspace: Pick<GitWorkspace, 'resolveBase' | 'fetchPrHead' | 'dropHalfRecords'>;
  /** Login `gh` làm namespace; vắng → bỏ qua bước đó (R1). */
  ghLogin?: Pick<GhLoginReader, 'read'> | undefined;
}

const BASE_ERRORS: ReadonlySet<string> = new Set(['fetch_failed', 'git_failed']);

async function orUnavailable<T>(read: () => Promise<T>): Promise<T | BaseUnavailable> {
  try {
    return await read();
  } catch (err) {
    if (err instanceof WorkspaceError && BASE_ERRORS.has(err.reason)) return { error: 'base_unavailable', message: err.message };
    throw err;
  }
}

export function workspacePrecheckPort(d: WorkspacePrecheckDeps): WorkspacePrecheckPort {
  return {
    async namespace({ repo, configured }) {
      return (await resolveNamespace(d.git, { repo, configured, login: d.ghLogin?.read ?? null }))?.user ?? null;
    },
    namespaceTaken: ({ repo, user }) => namespaceTaken(d.git, repo, user),
    resolveBase({ repo, baseBranch, mode }) {
      return orUnavailable(async () => {
        const r = await d.workspace.resolveBase({ repo, baseBranch, mode });
        const origin = await readOrigin(d.git, repo);
        return {
          baseSha: r.baseSha, baseRef: r.baseRef, stale: r.stale, ...(r.fetchedAt !== undefined ? { fetchedAt: r.fetchedAt } : {}),
          ...(origin ? { originHash: originHash(r.baseSha, origin) } : {}),
        };
      });
    },
    prHead: (req) => orUnavailable(() => d.workspace.fetchPrHead(req)),
    brokenRecord: async (repo) => (await d.workspace.dropHalfRecords(repo))[0] ?? null,
    async baseFeatures({ repo, sha }) {
      const [lfs, submodules] = await Promise.all([lfsRequiredAt(d.git, repo, sha), hasSubmodulesAt(d.git, repo, sha)]);
      return { lfs, submodules };
    },
    lfsAvailable: (repo) => lfsAvailable(d.git, repo),
  };
}
