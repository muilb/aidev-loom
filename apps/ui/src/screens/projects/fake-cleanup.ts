// Dữ liệu giả cho dọn dẹp (F10 R9, F12 R3d) trên engine giả: `project.cleanupWorktrees`, `project.remoteBranches`,
// `project.deleteRemoteBranches`, và `audit.list` chỉ cho event `workspace_created` (worktree tạo gần nhất, R3d). Engine thật: T-10-13 (#304, #309). `moveBranch` mô phỏng branch tiến sau khi liệt kê
// (→ `branch_moved`); `failWith` cho branch lỗi theo mã R9 (engine kiểm lại, không tin UI).
import { ApiFailure, apiError, type ApiErrorCode, type ApiOutput, type ApiParsedInput, type RemoteBranchDeleteError } from '@aidev/contracts';

type WorktreeItem = ApiOutput<'project.cleanupWorktrees'>['items'][number];
type BranchView = ApiOutput<'project.remoteBranches'>['items'][number];

export interface FakeCleanupSeed {
  worktrees?: Array<Omit<WorktreeItem, 'removed' | 'error'>>;
  branches?: BranchView[];
  /** Branch → mã lỗi khi xoá (ngoài `branch_moved`, mã đó tính theo sha). */
  failWith?: Record<string, RemoteBranchDeleteError>;
  user?: string;
  /** Event `workspace_created` mới nhất của một project (`payload` để nguyên, test payload sai schema). */
  workspaceCreated?: { projectId: string; sessionId: string; ts: number; payload: unknown };
  /** `audit.list` ném lỗi mã này. */
  auditFail?: ApiErrorCode;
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
      'audit.list': ({ filter }: ApiParsedInput<'audit.list'>): ApiOutput<'audit.list'> => {
        if (seed.auditFail) throw new ApiFailure(apiError(seed.auditFail, 'fake audit.list'));
        const ev = seed.workspaceCreated;
        const hit = ev !== undefined && filter.types?.includes('workspace_created') === true && (filter.projectId === undefined || filter.projectId === ev.projectId);
        if (!hit) return { items: [], nextCursor: null };
        return {
          items: [{ id: 1, ts: ev.ts, sessionId: ev.sessionId, type: 'workspace_created', actor: 'system', payload: ev.payload, session: { seq: 1, title: 's', projectId: ev.projectId } }],
          nextCursor: null,
        };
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
