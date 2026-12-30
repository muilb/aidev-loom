// Tạo PR sau khi đã push (F10 R6): `gh` khi host là GitHub → link mở trang tạo PR của host (R6c). Cách nào lỗi cũng không làm fail
// bước, vì branch đã ở trên remote. Lệnh `pr.create` của project (cách 1) ở `engine-host/src/pr-command.ts`.
import { type AbortSignalLike, type PrConfig, type PrKind, prLinkOf, resolvePrHost } from '@aidev/contracts';
import { hasOrigin } from './fetch.ts';
import type { GhClient } from './gh.ts';
import { WorkspaceError, type GitClient } from './git.ts';
import { ghCreate, type PrDraft } from './pr-gh.ts';
import { assertOwnBranch } from './push.ts';

export interface CreatePrRequest extends PrDraft {
  user: string;
  /** Khối `pr` của project (R6b); vắng = đoán host theo remote. */
  pr?: Pick<PrConfig, 'host' | 'new_url'> | undefined;
  /** Chỉ lấy link, không thử `gh` (R6: lệnh của project đã thử mà không ra PR). */
  linkOnly?: boolean | undefined;
  signal?: AbortSignalLike;
}

/** Trần `url` của `GitPrOutputSchema`. */
const PR_URL_MAX = 2000;

/** Không có remote → `local`. Đã push thì luôn là `pr` hoặc `compare`; `compare` vắng `url` khi không suy được trang web của host. */
export interface CreatePrResult {
  kind: PrKind;
  url?: string;
  via?: 'gh' | 'link';
  /** Đã thử `gh` mà không ra PR; máy không có `gh` thì không phải lỗi. */
  fallbackReason?: 'gh_failed';
}

export async function createPr(git: GitClient, gh: GhClient | undefined, req: CreatePrRequest): Promise<CreatePrResult> {
  assertOwnBranch(req.branch, req.user);
  const ok = await git.run(req.worktree, ['check-ref-format', `refs/heads/${req.baseBranch}`], { okCodes: [0, 1] });
  if (req.baseBranch.startsWith('-') || ok.exitCode !== 0) throw new WorkspaceError('git_failed', `Branch base không hợp lệ: ${req.baseBranch}`);
  if (!(await hasOrigin(git, req.worktree))) return { kind: 'local' };
  const remoteUrl = await git.out(req.worktree, ['remote', 'get-url', 'origin']);
  const host = resolvePrHost(req.pr?.host, remoteUrl);
  const tried = gh !== undefined && host === 'github' && req.linkOnly !== true;
  if (tried) {
    // Base không có trên remote → bỏ `--base` (gh dùng branch mặc định của repo).
    const heads = await git.out(req.worktree, ['ls-remote', '--heads', 'origin', `refs/heads/${req.baseBranch}`], { signal: req.signal, timeoutMs: 60_000 });
    const url = await ghCreate(gh, req, heads !== '');
    if (url !== null) return { kind: 'pr', url, via: 'gh' };
  }
  const link = prLinkOf({ host, newUrl: req.pr?.new_url, remoteUrl, baseBranch: req.baseBranch, branch: req.branch });
  // Link dài quá trần thì bỏ link: đã push rồi, output không được làm hỏng bước.
  return { kind: 'compare', ...(link !== undefined && link.length <= PR_URL_MAX ? { url: link } : {}), via: 'link', ...(tried ? { fallbackReason: 'gh_failed' } : {}) };
}
