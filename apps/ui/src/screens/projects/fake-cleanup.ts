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
  /**
   * `project.diskUsage` (T-12-32): lần gọi thứ i trả phần tử thứ i (hết thì lặp phần tử cuối); chuỗi = ném lỗi mã đó.
   * Vắng → không có handler (engine cũ, `unsupported`).
   */
  diskUsage?: Array<ApiOutput<'project.diskUsage'> | ApiErrorCode>;
}

export function createFakeCleanup(seed: FakeCleanupSeed = {}) {
  let worktrees = [...(seed.worktrees ?? [])];
  const branches = [...(seed.branches ?? [])];
  const usage = seed.diskUsage;
  let usageCalls = 0;
  const diskUsage = usage && usage.length > 0
    ? {
      'project.diskUsage': (): ApiOutput<'project.diskUsage'> => {
        const r = usage[Math.min(usageCalls++, usage.length - 1)] as ApiOutput<'project.diskUsage'> | ApiErrorCode;
        if (typeof r === 'string') throw new ApiFailure(apiError(r, 'fake project.diskUsage'));
        return r;
      },
    }
    : {};
  return {
    /** Session chạy lại rồi kết thúc sau khi đã liệt kê. */
    touchWorktree(sessionId: string, endedAt: number) {
      worktrees = worktrees.map((w) => (w.sessionId === sessionId ? { ...w, endedAt } : w));
    },
    moveBranch(branch: string, sha: string) {
      const b = branches.find((x) => x.branch === branch);
      if (b) b.sha = sha;
    },
    handlers: {
      ...diskUsage,
      'project.cleanupWorktrees': ({ dryRun, expected }: ApiParsedInput<'project.cleanupWorktrees'>): ApiOutput<'project.cleanupWorktrees'> => {
        // Mục có `foreign`: engine chỉ biết khi gỡ, và để nguyên.
        const same = (e: NonNullable<typeof expected>[number]) => worktrees.find((w) => w.sessionId === e.sessionId && w.endedAt === e.endedAt);
        const listed = expected ? expected.flatMap((e) => same(e) ?? []) : worktrees;
        const changed = (expected ?? []).filter((e) => !same(e)).map((e) => ({ ...e, sizeBytes: null, removed: false, changed: true as const }));
        const items = listed.map(({ foreign, ...w }) => ({ ...w, removed: !dryRun && foreign === undefined, ...(!dryRun && foreign !== undefined && { foreign }) }));
        if (!dryRun) worktrees = worktrees.filter((w) => w.foreign !== undefined || !listed.includes(w));
        return { dryRun, items: [...items, ...changed], truncated: false };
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
