// Dọn dẹp (F10 R9, F12 R3d, AC-10-19; Q-F10-2): `project.cleanupWorktrees`, `project.remoteBranches`,
// `project.deleteRemoteBranches`. Lõi chọn mục theo R9; việc git (gỡ worktree, `ls-remote`, `gh`, push xoá) qua cổng
// `CleanupPort` do engine-host nối bằng `adapters/git`. Không bao giờ liệt kê / xoá ngoài namespace `aidev/<user>/*`.
import {
  type ApiInput, type ApiOutput, CLEANUP_LIMITS, isOwnBranch, type RemoteBranch, type RemoteBranchDeleteResult, WorkspaceInfoSchema,
} from '@aidev/contracts';
import type { KernelServices } from '@aidev/kernel';
import { projectFail } from './register.ts';
import type { ProjectRow } from './store.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Khai tạm đến khi contracts PR #303 đồng bộ xuống `int/p2-2a` (sau đó dùng `CLEANUP_DEFAULT_DAYS`,
 * `REMOTE_BRANCH_DELETE_ERRORS` và hai input mới của contracts). Schema input trên int chưa có `olderThanDays` /
 * `expectedShas` nên router chưa chuyển hai trường này tới đây; handler đã đọc sẵn.
 */
export const CLEANUP_DEFAULT_DAYS = 30;
export type RemoteBranchDeleteError = 'branch_moved' | 'pr_open' | 'pr_unknown' | 'session_active' | 'too_recent';
export type RemoteBranchesRequest = ApiInput<'project.remoteBranches'> & { olderThanDays?: number };
export type DeleteRemoteBranchesRequest = ApiInput<'project.deleteRemoteBranches'> & {
  expectedShas?: Readonly<Record<string, string>>;
  olderThanDays?: number;
};

/** Cổng git của dọn dẹp; engine-host nối bằng `adapters/git` (dùng chung `RepoMutex`, `gh` tuyệt đối). */
export interface CleanupPort {
  /** Namespace `<user>` của dev (F10 R1), như tiền kiểm workspace; null = không xác định. */
  namespace(req: { repo: string; configured: string | null }): Promise<string | null>;
  /** Thư mục worktree còn trên đĩa không, và dung lượng (null = không đo được). */
  worktreeSize(path: string): Promise<{ exists: boolean; sizeBytes: number | null }>;
  /** `worktree remove` trong khoá repo; còn thay đổi chưa commit → lỗi `dirty_tree`; không xoá branch. */
  removeWorktree(req: { repo: string; path: string }): Promise<void>;
  listRemoteBranches(req: { repo: string; user: string }): Promise<RemoteBranch[]>;
  /** Branch có sha mong đợi xoá bằng `--force-with-lease`; remote đã tiến → `failed` `branch_moved`. */
  deleteRemoteBranches(req: { repo: string; user: string; branches: readonly string[]; expectedShas: Readonly<Record<string, string>> }): Promise<RemoteBranchDeleteResult>;
}

interface SessionWs {
  sessionId: string;
  endedAt: number | null;
  resumable: boolean;
  path: string;
  branch: string;
}

/** Session của project đã có worktree (`workspace_json`), cũ trước. */
function sessionWorkspaces(services: Pick<KernelServices, 'db'>, projectId: string): SessionWs[] {
  const rows = services.db
    .prepare(
      `SELECT id, ended_at AS endedAt, resumable, workspace_json AS ws FROM sessions
        WHERE project_id = ? AND workspace_json IS NOT NULL ORDER BY ended_at ASC, id ASC`,
    )
    .all<{ id: string; endedAt: number | null; resumable: number; ws: string }>(projectId);
  const out: SessionWs[] = [];
  for (const r of rows) {
    let raw: unknown;
    try {
      raw = JSON.parse(r.ws);
    } catch {
      continue;
    }
    const ws = WorkspaceInfoSchema.safeParse(raw);
    if (ws.success) out.push({ sessionId: r.id, endedAt: r.endedAt, resumable: r.resumable === 1, path: ws.data.path, branch: ws.data.branch });
  }
  return out;
}

const errorText = (err: unknown): string => {
  const reason = (err as { reason?: unknown } | null)?.reason;
  const text = typeof reason === 'string' ? reason : err instanceof Error ? err.message : String(err);
  return text.slice(0, 2000) || 'git_failed';
};

async function requireUser(port: CleanupPort, row: ProjectRow): Promise<string> {
  const user = await port.namespace({ repo: row.path, configured: row.meta.settings.namespace });
  if (user === null) throw projectFail('validation_failed', 'Không xác định được namespace aidev/<user>/ (F10 R1)', { reason: 'namespace_missing' });
  return user;
}

/**
 * R9: worktree của session đã kết thúc quá N ngày, thư mục còn trên đĩa. Bỏ session `failed` còn `resumable` (tiếp tục
 * được thì cần worktree). `dryRun: false` gỡ đúng các mục trả về, từng mục một; lỗi của mục ghi vào `error`.
 */
export async function cleanupWorktrees(
  services: Pick<KernelServices, 'db' | 'now'>,
  port: CleanupPort,
  row: ProjectRow,
  input: ApiInput<'project.cleanupWorktrees'>,
): Promise<ApiOutput<'project.cleanupWorktrees'>> {
  const cutoff = services.now() - input.olderThanDays * DAY_MS;
  const items: ApiOutput<'project.cleanupWorktrees'>['items'] = [];
  let truncated = false;
  for (const s of sessionWorkspaces(services, row.id)) {
    if (s.endedAt === null || s.endedAt >= cutoff || s.resumable) continue;
    const size = await port.worktreeSize(s.path);
    if (!size.exists) continue;
    if (items.length >= CLEANUP_LIMITS.maxItems) {
      truncated = true;
      break;
    }
    items.push({ sessionId: s.sessionId, path: s.path, branch: s.branch, endedAt: s.endedAt, sizeBytes: size.sizeBytes, removed: false });
  }
  if (!input.dryRun) {
    for (const item of items) {
      try {
        await port.removeWorktree({ repo: row.path, path: item.path });
        item.removed = true;
      } catch (err) {
        item.error = errorText(err);
      }
    }
  }
  return { dryRun: input.dryRun, items, truncated };
}

interface Candidate extends RemoteBranch {
  sessionId: string | null;
  sessionEndedAt: number | null;
  /** null = được chọn để xoá (R9). */
  blocked: RemoteBranchDeleteError | null;
}

/** Ghép branch trên remote với session và áp R9: PR merged / closed, hoặc không PR + session kết thúc quá N ngày. */
function candidates(services: Pick<KernelServices, 'db' | 'now'>, row: ProjectRow, user: string, remote: RemoteBranch[], days: number): Candidate[] {
  const cutoff = services.now() - days * DAY_MS;
  const bySession = new Map<string, SessionWs>();
  for (const s of sessionWorkspaces(services, row.id)) {
    // Cùng branch ở nhiều session (không nên có): session chưa kết thúc thắng — thận trọng.
    const prev = bySession.get(s.branch);
    if (prev === undefined || s.endedAt === null || (prev.endedAt !== null && s.endedAt > prev.endedAt)) bySession.set(s.branch, s);
  }
  return remote
    .filter((b) => isOwnBranch(b.branch, user))
    .map((b) => {
      const s = bySession.get(b.branch);
      const sessionId = s?.sessionId ?? null;
      const sessionEndedAt = s?.endedAt ?? null;
      let blocked: RemoteBranchDeleteError | null = null;
      if (s !== undefined && s.endedAt === null) blocked = 'session_active';
      else if (b.pr === 'open') blocked = 'pr_open';
      else if (b.pr === 'unknown') blocked = 'pr_unknown';
      else if (b.pr === 'none' && (sessionEndedAt === null || sessionEndedAt >= cutoff)) blocked = 'too_recent';
      return { ...b, sessionId, sessionEndedAt, blocked };
    });
}

/** `project.remoteBranches` (R9): chỉ branch được chọn để xoá của chính dev. */
export async function remoteBranches(
  services: Pick<KernelServices, 'db' | 'now'>,
  port: CleanupPort,
  row: ProjectRow,
  input: RemoteBranchesRequest,
): Promise<ApiOutput<'project.remoteBranches'>> {
  const user = await requireUser(port, row);
  const remote = await port.listRemoteBranches({ repo: row.path, user });
  const ok = candidates(services, row, user, remote, input.olderThanDays ?? CLEANUP_DEFAULT_DAYS).filter((c) => c.blocked === null);
  const items = ok
    .slice(0, CLEANUP_LIMITS.maxItems)
    .map(({ branch, sha, pr, sessionId, sessionEndedAt }) => ({ branch, sha, pr, sessionId, sessionEndedAt }));
  return { user, items, truncated: ok.length > items.length };
}

/**
 * `project.deleteRemoteBranches` (R9): branch ngoài namespace → `namespace_violation`, không xoá gì. Engine liệt kê lại
 * và kiểm lại R9, không tin UI; sha mong đợi = sha UI gửi (nếu có, khác remote → `branch_moved`), không có thì sha vừa
 * liệt kê, nên branch tiến lên giữa lần liệt kê này và lần push cũng không bị xoá.
 */
export async function deleteRemoteBranches(
  services: Pick<KernelServices, 'db' | 'now'>,
  port: CleanupPort,
  row: ProjectRow,
  input: DeleteRemoteBranchesRequest,
): Promise<ApiOutput<'project.deleteRemoteBranches'>> {
  const user = await requireUser(port, row);
  const outside = input.branches.filter((b) => !isOwnBranch(b, user));
  if (outside.length > 0) {
    throw projectFail('invalid_input', `Chỉ xoá được aidev/${user}/… của chính dev (F10 R9)`, {
      reason: 'namespace_violation',
      details: { branches: outside.join(', ').slice(0, 1000) },
    });
  }
  const remote = await port.listRemoteBranches({ repo: row.path, user });
  const listed = new Map(candidates(services, row, user, remote, input.olderThanDays ?? CLEANUP_DEFAULT_DAYS).map((c) => [c.branch, c]));
  const deleted: string[] = [];
  const failed: { branch: string; error: string }[] = [];
  const toDelete: string[] = [];
  const expectedShas: Record<string, string> = {};
  for (const b of new Set(input.branches)) {
    const c = listed.get(b);
    const expected = input.expectedShas?.[b];
    // Không còn trên remote: coi như đã xoá (như adapter).
    if (c === undefined) deleted.push(b);
    else if (expected !== undefined && expected !== c.sha) failed.push({ branch: b, error: 'branch_moved' });
    else if (c.blocked !== null) failed.push({ branch: b, error: c.blocked });
    else {
      toDelete.push(b);
      expectedShas[b] = c.sha;
    }
  }
  if (toDelete.length > 0) {
    const res = await port.deleteRemoteBranches({ repo: row.path, user, branches: toDelete, expectedShas });
    deleted.push(...res.deleted);
    failed.push(...res.failed);
  }
  return { deleted, failed };
}
