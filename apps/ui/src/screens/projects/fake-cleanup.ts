// Dữ liệu giả cho dọn dẹp (F10 R9, F12 R3d) trên engine giả: `project.cleanupWorktrees`, `project.remoteBranches`,
// `project.deleteRemoteBranches`. Engine thật: T-10-13 (#304, #309). `moveBranch` mô phỏng branch tiến sau khi liệt kê
// (→ `branch_moved`); `failWith` cho branch lỗi theo mã R9 (engine kiểm lại, không tin UI).
import type { ApiOutput, ApiParsedInput, RemoteBranchDeleteError } from '@aidev/contracts';

type WorktreeItem = ApiOutput<'project.cleanupWorktrees'>['items'][number];
type BranchView = ApiOutput<'project.remoteBranches'>['items'][number];

export interface FakeCleanupSeed {
  worktrees?: Array<Omit<WorktreeItem, 'removed' | 'error'>>;
  branches?: BranchView[];
  /** Branch → mã lỗi khi xoá (ngoài `branch_moved`, mã đó tính theo sha). */
  failWith?: Record<string, RemoteBranchDeleteError>;
  user?: string;
}

export function createFakeCleanup(seed: FakeCleanupSeed = {}) {
  let worktrees = [...(seed.worktrees ?? [])];
  const branches = [...(seed.branches ?? [])];
  return {
    moveBranch(branch: string, sha: string) {
      const b = branches.find((x) => x.branch === branch);
      if (b) b.sha = sha;
    },
    handlers: {
      'project.cleanupWorktrees': ({ dryRun }: ApiParsedInput<'project.cleanupWorktrees'>): ApiOutput<'project.cleanupWorktrees'> => {
        const items = worktrees.map((w) => ({ ...w, removed: !dryRun }));
        if (!dryRun) worktrees = [];
        return { dryRun, items, truncated: false };
      },
      'project.remoteBranches': (): ApiOutput<'project.remoteBranches'> => ({ user: seed.user ?? 'dev', items: branches.map((b) => ({ ...b })), truncated: false }),
      'project.deleteRemoteBranches': ({ branches: names, expectedShas }: ApiParsedInput<'project.deleteRemoteBranches'>): ApiOutput<'project.deleteRemoteBranches'> => {
        const out: ApiOutput<'project.deleteRemoteBranches'> = { deleted: [], failed: [] };
        for (const name of names) {
          const i = branches.findIndex((b) => b.branch === name);
          const err = i >= 0 && expectedShas?.[name] !== undefined && branches[i]?.sha !== expectedShas[name] ? 'branch_moved' : seed.failWith?.[name];
          if (err) out.failed.push({ branch: name, error: err });
          else {
            if (i >= 0) branches.splice(i, 1);
            out.deleted.push(name);
          }
        }
        return out;
      },
    },
  };
}
