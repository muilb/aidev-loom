// Dọn dẹp (F10 R9, AC-10-19): gỡ worktree của session đã kết thúc (khoá repo, không xoá branch), liệt kê / xoá
// branch `aidev/<user>/*` trên remote của chính dev. Không bao giờ liệt kê / xoá ngoài namespace, kể cả khi gọi trực tiếp.
import fs from 'node:fs';
import {
  BranchUserSchema, isOwnCleanupBranch, ownBranchPrefix, type AbortSignalLike, type GitWorkspacePort, type RemoteBranch, type RemoteBranchDeleteError,
  type RemoteBranchDeleteResult,
} from '@aidev/contracts';
import { pathKey } from '@aidev/adapter-process';
import { worktreeGitDir } from './clean.ts';
import { hasOrigin } from './fetch.ts';
import { ghOk, type GhClient } from './gh.ts';
import { NETWORK_TIMEOUT_MS, WorkspaceError } from './git.ts';
import { assertOrigin, assertOwnBranch, type PushCtx } from './push.ts';
import { assertSubmodulesSafe } from './submodule-links.ts';

/** Số PR tối đa đọc qua `gh pr list`; chạm trần mà không thấy branch → `unknown` thay vì `none`. */
export const PR_LIST_LIMIT = 1000;
/** Tổng độ dài đối số mỗi lần `push` xoá (giữ dòng lệnh Windows < 32 K ký tự). */
const PUSH_ARGS_MAX_CHARS = 24_000;
const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

function assertUser(user: string): void {
  if (!BranchUserSchema.safeParse(user).success) throw new WorkspaceError('namespace_violation', `Namespace không hợp lệ: "${user}" (F10 R1)`);
}

/** Đường dẫn các worktree của repo theo `git worktree list --porcelain -z`; phần tử đầu là worktree chính. */
async function worktreePaths(c: PushCtx, repo: string, signal?: AbortSignalLike): Promise<string[]> {
  const out = (await c.git.run(repo, ['worktree', 'list', '--porcelain', '-z'], { signal })).stdout;
  return out
    .split('\0')
    .filter((f) => f.startsWith('worktree '))
    .map((f) => f.slice('worktree '.length));
}

/**
 * `worktree remove` trong khoá repo (INV-19); branch giữ nguyên (R9). Worktree còn thay đổi chưa commit (kể cả file
 * chưa track, trong submodule), hay submodule không kiểm được (`assertSubmodulesSafe`) → `dirty_tree`, không gỡ. `--force` chỉ để gỡ được worktree có submodule hoặc thư mục
 * đã mất; file bị ignore (build, cache) bị xoá cùng worktree.
 */
export async function removeWorktree(c: PushCtx, req: { repo: string; path: string; signal?: AbortSignalLike }): Promise<void> {
  const sig = { signal: req.signal };
  if (req.path === '' || req.path.startsWith('-')) throw new WorkspaceError('git_failed', `Đường dẫn worktree không hợp lệ: ${req.path}`);
  await c.locked(req.repo, req.signal, async () => {
    const paths = await worktreePaths(c, req.repo, req.signal);
    const key = pathKey(req.path);
    const idx = paths.findIndex((p) => pathKey(p) === key);
    if (idx < 0) throw new WorkspaceError('git_failed', `"${req.path}" không phải worktree của repo này`);
    if (idx === 0) throw new WorkspaceError('git_failed', `"${req.path}" là worktree chính của repo — không gỡ`);
    const target = paths[idx] ?? req.path;
    // Thư mục đã mất → chỉ dọn bản ghi worktree.
    if (fs.existsSync(target)) {
      // `status` vào từng submodule: session có thể đã dừng vì cấu hình git và chưa ai dọn.
      await assertSubmodulesSafe(c.git, target, await worktreeGitDir(c.git, req.repo, target, req.signal), req.signal);
      const st = await c.git.run(target, ['status', '--porcelain', '--untracked-files=all', '--ignore-submodules=none'], sig);
      if (st.stdout.trim() !== '') throw new WorkspaceError('dirty_tree', `Worktree "${target}" còn thay đổi chưa commit — không gỡ (R9)`);
    }
    await c.write(req.repo, ['worktree', 'remove', '--force', target], sig);
  });
}

type PrState = RemoteBranch['pr'];
/** Nhiều PR cùng branch: lấy trạng thái đứng trên. `unknown` trên `closed`: còn một PR đã gộp không khớp commit thì chưa chắc xoá được. */
const RANK: Record<string, number> = { open: 4, merged: 3, unknown: 2, closed: 1 };

/**
 * Trạng thái PR theo branch (PR từ chính repo, không tính fork); `gh` lỗi → null. PR đã gộp chỉ tính khi commit cuối của PR đúng là commit
 * đang ở remote (`shas`): đẩy thêm sau khi gộp, hay máy khác dùng lại tên branch, thì phần mới chưa vào đâu → `unknown`, không xoá được.
 */
async function prStates(gh: GhClient, cwd: string, user: string, shas: ReadonlyMap<string, string>): Promise<{ states: Map<string, PrState>; complete: boolean } | null> {
  const args = ['pr', 'list', '--state', 'all', '--limit', String(PR_LIST_LIMIT), '--json', 'headRefName,headRefOid,state,isCrossRepository'];
  const r = await gh.run(cwd, args, { timeoutMs: 60_000 });
  if (!ghOk(r)) return null;
  let rows: unknown;
  try {
    rows = JSON.parse(r.stdout);
  } catch {
    return null;
  }
  if (!Array.isArray(rows)) return null;
  const states = new Map<string, PrState>();
  for (const row of rows as { headRefName?: unknown; headRefOid?: unknown; state?: unknown; isCrossRepository?: unknown }[]) {
    if (row.isCrossRepository === true || typeof row.headRefName !== 'string' || typeof row.state !== 'string') continue;
    if (!isOwnCleanupBranch(row.headRefName, user)) continue;
    const state = row.state.toLowerCase();
    const s = state === 'merged' && row.headRefOid !== shas.get(row.headRefName) ? 'unknown' : state;
    const rank = RANK[s];
    if (rank === undefined) continue;
    const prev = states.get(row.headRefName);
    if (prev === undefined || rank > (RANK[prev] ?? 0)) states.set(row.headRefName, s as PrState);
  }
  return { states, complete: rows.length < PR_LIST_LIMIT };
}

/** Chỉ `aidev/<user>/*` của chính dev trên `origin` (R9); trạng thái PR qua `gh` khi có, không có / lỗi → `unknown`. */
export async function listRemoteBranches(
  c: PushCtx,
  gh: GhClient | undefined,
  req: { repo: string; user: string; signal?: AbortSignalLike },
): Promise<RemoteBranch[]> {
  assertUser(req.user);
  if (!(await hasOrigin(c.git, req.repo))) return [];
  const prefix = `refs/heads/${ownBranchPrefix(req.user)}`;
  const sig = { signal: req.signal, timeoutMs: NETWORK_TIMEOUT_MS };
  const out = await c.git.out(req.repo, ['ls-remote', '--heads', 'origin', `${prefix}*`], sig);
  const found: { branch: string; sha: string }[] = [];
  for (const line of out.split('\n')) {
    const [sha, ref] = line.trim().split(/\s+/);
    if (sha === undefined || ref === undefined || !ref.startsWith(prefix)) continue;
    const branch = ref.slice('refs/heads/'.length);
    // ls-remote khớp theo đuôi: lọc lại đúng namespace và dạng R1.
    if (isOwnCleanupBranch(branch, req.user)) found.push({ branch, sha });
  }
  if (found.length === 0) return [];
  const prs = gh ? await prStates(gh, req.repo, req.user, new Map(found.map((b) => [b.branch, b.sha]))) : null;
  return found
    .sort((a, b) => (a.branch < b.branch ? -1 : a.branch > b.branch ? 1 : 0))
    .map(({ branch, sha }) => {
      const known = prs?.states.get(branch);
      const pr: PrState = prs === null ? 'unknown' : (known ?? (prs.complete ? 'none' : 'unknown'));
      return { branch, sha, pr };
    });
}

/** Mã lỗi khi branch trên remote không còn ở sha mong đợi (contracts `REMOTE_BRANCH_DELETE_ERRORS`). */
export const BRANCH_MOVED: RemoteBranchDeleteError = 'branch_moved';

/** Request xoá branch trên remote (contracts `GitWorkspacePort.deleteRemoteBranches`, kèm `expectedShas`). */
export type DeleteRemoteBranchesRequest = Parameters<GitWorkspacePort['deleteRemoteBranches']>[0];

/** Chia đối số push theo độ dài (giữ dòng lệnh Windows < 32 K ký tự). */
function chunkByLength(groups: readonly string[][]): string[][] {
  const out: string[][] = [];
  let cur: string[] = [];
  let len = 0;
  for (const g of groups) {
    const n = g.reduce((s, a) => s + a.length + 3, 0);
    if (cur.length > 0 && len + n > PUSH_ARGS_MAX_CHARS) {
      out.push(cur);
      cur = [];
      len = 0;
    }
    cur.push(...g);
    len += n;
  }
  if (cur.length > 0) out.push(cur);
  return out;
}

/**
 * Xoá branch trên `origin` dev đã chọn (R9). Một branch ngoài `aidev/<user>/` → `namespace_violation`, không xoá gì.
 * Branch có sha mong đợi xoá bằng `--force-with-lease=refs/heads/<b>:<sha>`: remote đã tiến (hoặc đổi) sau khi liệt kê
 * → git từ chối (`stale info`), branch vào `failed` với `branch_moved`. Sau khi push, đọc lại remote: branch không còn →
 * `deleted` (kể cả branch đã mất từ trước), còn → `failed`.
 */
export async function deleteRemoteBranches(c: PushCtx, req: DeleteRemoteBranchesRequest): Promise<RemoteBranchDeleteResult> {
  assertUser(req.user);
  for (const b of req.branches) assertOwnBranch(b, req.user);
  const branches = [...new Set(req.branches)];
  if (branches.length === 0) return { deleted: [], failed: [] };
  const expected = new Map<string, string>();
  for (const b of branches) {
    const sha = req.expectedShas?.[b];
    if (sha === undefined) continue;
    if (!SHA.test(sha)) throw new WorkspaceError('git_failed', `Sha mong đợi của "${b}" không hợp lệ: ${sha}`);
    expected.set(b, sha);
  }
  if (!(await hasOrigin(c.git, req.repo))) throw new WorkspaceError('git_failed', 'Repo không có remote origin');
  const sig = { signal: req.signal, timeoutMs: NETWORK_TIMEOUT_MS };
  for (const b of branches) await c.git.run(req.repo, ['check-ref-format', `refs/heads/${b}`]);
  const rejected = new Map<string, string>();
  const groups = branches.map((b) => {
    const sha = expected.get(b);
    return sha === undefined ? [`:refs/heads/${b}`] : [`--force-with-lease=refs/heads/${b}:${sha}`, `:refs/heads/${b}`];
  });
  await c.locked(req.repo, req.signal, async () => {
    await assertOrigin(c.git, req.repo, { remote: 'origin', expectOrigin: req.expectOrigin, signal: req.signal });
    for (const args of chunkByLength(groups)) {
      const leases = args.filter((a) => a.startsWith('--'));
      const refs = args.filter((a) => !a.startsWith('--'));
      // Không `--atomic`: branch xoá được thì xoá; branch lỗi báo ở bước đọc lại.
      const r = await c.write(req.repo, ['push', '--no-verify', '--porcelain', ...leases, 'origin', ...refs], { ...sig, okCodes: [0, 1] });
      // Dòng porcelain `!\t(delete):refs/heads/<b>\t[rejected] (<lý do>)` (git cũ: không có `(delete)`) → lý do của branch.
      for (const line of r.stdout.split('\n')) {
        const m = /^!\t(?:\(delete\))?:refs\/heads\/(\S+)\t(.*)$/.exec(line.trim());
        if (m?.[1] !== undefined) rejected.set(m[1], (m[2] ?? '').trim());
      }
    }
  });
  const left = await c.git.out(req.repo, ['ls-remote', '--heads', 'origin', ...branches.map((b) => `refs/heads/${b}`)], sig);
  const onRemote = new Set(left.split('\n').map((l) => l.trim().split(/\s+/)[1] ?? ''));
  const result: RemoteBranchDeleteResult = { deleted: [], failed: [] };
  for (const b of branches) {
    if (!onRemote.has(`refs/heads/${b}`)) result.deleted.push(b);
    else {
      const why = rejected.get(b) ?? '';
      result.failed.push({ branch: b, error: expected.has(b) && /stale info/i.test(why) ? BRANCH_MOVED : why || 'push_rejected' });
    }
  }
  return result;
}
