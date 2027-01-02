// Dọn dẹp (F10 R9, F12 R3d, AC-10-19; Q-F10-2): `project.cleanupWorktrees`, `project.remoteBranches`,
// `project.deleteRemoteBranches`. Lõi chọn mục theo R9; việc git (gỡ worktree, `ls-remote`, `gh`, push xoá) qua cổng
// `CleanupPort` do engine-host nối bằng `adapters/git`. Không bao giờ liệt kê / xoá ngoài namespace `aidev/<user>/*`.
import {
  apiError, type ApiErrorCode, ApiFailure, type ApiInput, type ApiOutput, CLEANUP_DEFAULT_DAYS, CLEANUP_LIMITS, type CleanupExpectedItem, isOwnCleanupBranch, isOwnMemoryBranch, type RemoteBranch, type RemoteBranchDeleteError,
  type RemoteBranchDeleteResult, WorkspaceInfoSchema,
} from '@aidev/contracts';
import type { KernelServices } from '@aidev/kernel';
import { type HalfWorktreePort, halfWorktrees, removeHalf } from './half.ts';

/** Phần của bản ghi project mà dọn dẹp cần; `service-project` truyền nguyên dòng của nó. */
export interface CleanupProject {
  id: string;
  path: string;
  meta: { baseBranch: string | null; settings: { namespace: string | null } };
}

const cleanupFail = (code: ApiErrorCode, message: string, extra: Parameters<typeof apiError>[2] = {}) =>
  new ApiFailure(apiError(code, message, extra));

const DAY_MS = 24 * 60 * 60 * 1000;

/** Cổng git của dọn dẹp; engine-host nối bằng `adapters/git` (dùng chung `RepoMutex`, `gh` tuyệt đối). */
export interface CleanupPort extends HalfWorktreePort {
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

export interface SessionWs {
  sessionId: string;
  endedAt: number | null;
  resumable: boolean;
  path: string;
  branch: string;
}

/** Session của project đã có worktree (`workspace_json`), cũ trước. */
export function sessionWorkspaces(services: Pick<KernelServices, 'db'>, projectId: string): SessionWs[] {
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

type Item = ApiOutput<'project.cleanupWorktrees'>['items'][number];
/** Mục người dùng đã xem và mục vừa liệt kê là một khi mọi phần này giống nhau: session chạy lại rồi kết thúc thì `endedAt` đã khác. */
const itemKey = (i: CleanupExpectedItem): string => JSON.stringify([i.sessionId, i.path, i.branch, i.endedAt, i.unfinished ?? null]);

const errorText = (err: unknown): string => {
  const reason = (err as { reason?: unknown } | null)?.reason;
  const message = err instanceof Error ? err.message : String(err);
  // Kèm thông báo: mã lỗi không đủ để dev biết gỡ thế nào.
  const text = typeof reason === 'string' ? `${reason}: ${message}` : message;
  return text.slice(0, 2000) || 'git_failed';
};

async function requireUser(port: CleanupPort, row: CleanupProject): Promise<string> {
  const user = await port.namespace({ repo: row.path, configured: row.meta.settings.namespace });
  if (user === null) throw cleanupFail('validation_failed', 'Không xác định được namespace aidev/<user>/ (F10 R1)', { reason: 'namespace_missing' });
  return user;
}

/**
 * R9: worktree của session đã kết thúc quá N ngày, thư mục còn trên đĩa. Bỏ session `failed` còn `resumable` (tiếp tục
 * được thì cần worktree). `dryRun: false` gỡ đúng các mục trả về, từng mục một; lỗi của mục ghi vào `error`.
 * Có `expected` thì chỉ xét các mục đó, theo đúng thứ tự gửi lên; mục nào không còn như lúc xem thì trả `changed`, không gỡ.
 */
export async function cleanupWorktrees(
  services: Pick<KernelServices, 'db' | 'now'>,
  port: CleanupPort,
  row: CleanupProject,
  input: ApiInput<'project.cleanupWorktrees'>,
): Promise<ApiOutput<'project.cleanupWorktrees'>> {
  const cutoff = services.now() - input.olderThanDays * DAY_MS;
  const wanted = input.expected && new Set(input.expected.map(itemKey));
  const isWanted = (i: CleanupExpectedItem): boolean => wanted?.has(itemKey(i)) ?? true;
  const unfinished = await halfWorktrees(services, port, row);
  const half = new Set(unfinished.map((i) => i.sessionId));
  const halves = unfinished.filter(isWanted);
  let items = halves.slice(0, CLEANUP_LIMITS.maxItems);
  let truncated = halves.length > items.length;
  for (const s of sessionWorkspaces(services, row.id)) {
    if (s.endedAt === null || s.endedAt >= cutoff || s.resumable || half.has(s.sessionId)) continue;
    if (!isWanted({ sessionId: s.sessionId, path: s.path, branch: s.branch, endedAt: s.endedAt })) continue;
    const size = await port.worktreeSize(s.path);
    if (!size.exists) continue;
    if (items.length >= CLEANUP_LIMITS.maxItems) {
      truncated = true;
      break;
    }
    items.push({ sessionId: s.sessionId, path: s.path, branch: s.branch, endedAt: s.endedAt, sizeBytes: size.sizeBytes, removed: false });
  }
  if (input.expected) {
    const now = new Map(items.map((i) => [itemKey(i), i]));
    items = input.expected.map((e): Item => now.get(itemKey(e)) ?? { ...e, sizeBytes: null, removed: false, changed: true });
  }
  if (!input.dryRun) {
    for (const item of items) {
      if (item.changed) continue;
      try {
        if (item.unfinished) Object.assign(item, await removeHalf(services, port, row, item));
        else {
          await port.removeWorktree({ repo: row.path, path: item.path });
          item.removed = true;
        }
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

/** Ghép branch trên remote với session và áp R9: PR merged / closed, hoặc không PR + session kết thúc quá N ngày. Branch bài học: chỉ PR merged. Branch base của project: không bao giờ. */
function candidates(services: Pick<KernelServices, 'db' | 'now'>, row: CleanupProject, user: string, remote: RemoteBranch[], days: number): Candidate[] {
  const cutoff = services.now() - days * DAY_MS;
  const bySession = new Map<string, SessionWs>();
  for (const s of sessionWorkspaces(services, row.id)) {
    // Cùng branch ở nhiều session (không nên có): session chưa kết thúc thắng — thận trọng.
    const prev = bySession.get(s.branch);
    if (prev === undefined || s.endedAt === null || (prev.endedAt !== null && s.endedAt > prev.endedAt)) bySession.set(s.branch, s);
  }
  return remote
    .filter((b) => isOwnCleanupBranch(b.branch, user))
    .map((b) => {
      const s = bySession.get(b.branch);
      const sessionId = s?.sessionId ?? null;
      const sessionEndedAt = s?.endedAt ?? null;
      let blocked: RemoteBranchDeleteError | null = null;
      if (b.branch === row.meta.baseBranch) blocked = 'base_branch';
      else if (s !== undefined && s.endedAt === null) blocked = 'session_active';
      else if (b.pr === 'open') blocked = 'pr_open';
      else if (b.pr === 'unknown') blocked = 'pr_unknown';
      else if (b.pr === 'closed' && isOwnMemoryBranch(b.branch, user)) blocked = 'too_recent';
      else if (b.pr === 'none' && (sessionEndedAt === null || sessionEndedAt >= cutoff)) blocked = 'too_recent';
      return { ...b, sessionId, sessionEndedAt, blocked };
    });
}

/** `project.remoteBranches` (R9): chỉ branch được chọn để xoá của chính dev. */
export async function remoteBranches(
  services: Pick<KernelServices, 'db' | 'now'>,
  port: CleanupPort,
  row: CleanupProject,
  input: ApiInput<'project.remoteBranches'>,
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
  row: CleanupProject,
  input: ApiInput<'project.deleteRemoteBranches'>,
): Promise<ApiOutput<'project.deleteRemoteBranches'>> {
  const user = await requireUser(port, row);
  const outside = input.branches.filter((b) => !isOwnCleanupBranch(b, user));
  if (outside.length > 0) {
    throw cleanupFail('invalid_input', `Chỉ xoá được aidev/${user}/… của chính dev (F10 R9)`, {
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
      expectedShas[b] = expected ?? c.sha;
    }
  }
  if (toDelete.length > 0) {
    const res = await port.deleteRemoteBranches({ repo: row.path, user, branches: toDelete, expectedShas }).catch((err: unknown) => {
      // `origin` khác địa chỉ project đã ghi nhận (F10 R5): không xoá gì; màn hình nói lý do và cách đi tiếp.
      if ((err as { reason?: unknown } | null)?.reason !== 'remote_changed') throw err;
      throw cleanupFail('conflict', err instanceof Error ? err.message.slice(0, 2000) : 'remote_changed', { reason: 'remote_changed' });
    });
    deleted.push(...res.deleted);
    failed.push(...res.failed);
  }
  return { deleted, failed };
}
