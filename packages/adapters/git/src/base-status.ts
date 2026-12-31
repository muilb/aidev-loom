// Kiểm tra base đã đổi (F10 R5b): chỉ cảnh báo, không chặn, không rebase, không đụng worktree.
import { BASE_CONFLICT_FILES_MAX, type AbortSignalLike, type BaseStatus } from '@aidev/contracts';
import { commitOf, hasOrigin, type BaseResolver, type FetchCtx } from './fetch.ts';
import { WorkspaceError } from './git.ts';

const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

export interface BaseStatusRequest {
  worktree: string;
  /** `origin/<baseBranch>` (base remote) hoặc `<baseBranch>` (base local), như `ResolvedBase.baseRef`. */
  baseRef: string;
  baseSha: string;
  /** Commit sẽ push (`checkedSha`). */
  sha: string;
  signal?: AbortSignalLike;
}

async function refOfBase(c: FetchCtx, bases: BaseResolver, req: BaseStatusRequest): Promise<string> {
  const remote = req.baseRef.startsWith('origin/') && (await hasOrigin(c.git, req.worktree));
  const branch = remote ? req.baseRef.slice('origin/'.length) : req.baseRef;
  const ok = await c.git.run(req.worktree, ['check-ref-format', `refs/heads/${branch}`], { okCodes: [0, 1] });
  if (branch.startsWith('-') || ok.exitCode !== 0) throw new WorkspaceError('git_failed', `baseRef không hợp lệ: ${req.baseRef}`);
  if (!remote) return `refs/heads/${branch}`;
  // Fetch lỗi (offline) → so với `origin/<b>` đã có; vẫn là cảnh báo nên không chặn.
  await bases.fetchBase({ repo: req.worktree, baseBranch: branch, signal: req.signal });
  return `refs/remotes/origin/${branch}`;
}

/** Base vẫn là `baseSha` (hoặc không tiến) → null; đã tiến → `{aheadBy, conflicts, omitted?}` qua `merge-tree` trong khoá repo. */
export async function baseStatus(c: FetchCtx, bases: BaseResolver, req: BaseStatusRequest): Promise<BaseStatus | null> {
  const sig = { signal: req.signal };
  for (const s of [req.baseSha, req.sha]) {
    if (!SHA.test(s)) throw new WorkspaceError('git_failed', `Không phải sha đầy đủ: ${s}`);
  }
  const ref = await refOfBase(c, bases, req);
  const newBase = await commitOf(c.git, req.worktree, ref);
  if (newBase === null) throw new WorkspaceError('git_failed', `Không đọc được ${ref}`);
  if (newBase === req.baseSha) return null;
  const aheadBy = Number(await c.git.out(req.worktree, ['rev-list', '--count', `${req.baseSha}..${newBase}`], sig));
  if (!(aheadBy > 0)) return null;
  // `merge-tree` ghi object vào kho dùng chung → trong khoá repo (02 §14.1). Mã 0: sạch, 1: có xung đột.
  const r = await c.locked(req.worktree, req.signal, () =>
    c.write(req.worktree, ['merge-tree', '--write-tree', '-z', '--name-only', '--no-messages', newBase, req.sha], {
      ...sig,
      okCodes: [0, 1],
    }),
  );
  if (r.exitCode === 0) return { aheadBy, conflicts: [] };
  const [, ...files] = r.stdout.split('\0');
  const all = [...new Set(files.filter((f) => f.length > 0))];
  const omitted = all.length - BASE_CONFLICT_FILES_MAX;
  return { aheadBy, conflicts: all.slice(0, BASE_CONFLICT_FILES_MAX), ...(omitted > 0 ? { omitted } : {}) };
}
