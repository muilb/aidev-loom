// Tạo PR (F10 R6): `gh pr create` (body qua stdin, label `aidev` nếu repo đã có) → link compare → `local`.
// `gh` lỗi / chưa đăng nhập không làm fail bước: rơi xuống link compare (plan F10 §6).
import type { AbortSignalLike, PrKind } from '@aidev/contracts';
import { hasOrigin } from './fetch.ts';
import { ghOk, type GhClient } from './gh.ts';
import { WorkspaceError, type GitClient } from './git.ts';
import { stripCredentials } from './inspect.ts';
import { assertOwnBranch } from './push.ts';

export const AIDEV_LABEL = 'aidev';

export interface CreatePrRequest {
  worktree: string;
  branch: string;
  user: string;
  baseBranch: string;
  title: string;
  body: string;
  signal?: AbortSignalLike;
}

/** `https://<host>/<owner>/<repo>` từ URL remote (https hoặc ssh dạng `git@host:o/r.git`); không suy được → null. */
export function webUrlOf(remoteUrl: string): string | null {
  const url = stripCredentials(remoteUrl.trim()).replace(/\/+$/, '').replace(/\.git$/i, '');
  const PATH = '([\\w.-]+(?:/[\\w.-]+)+)';
  const m =
    new RegExp(`^https://([a-z0-9.-]+(?::\\d+)?)/${PATH}$`, 'i').exec(url) ??
    new RegExp(`^ssh://(?:[\\w.-]+@)?([a-z0-9.-]+)(?::\\d+)?/${PATH}$`, 'i').exec(url) ??
    new RegExp(`^[\\w.-]+@([a-z0-9.-]+):${PATH}$`, 'i').exec(url);
  return m ? `https://${m[1]}/${m[2]}` : null;
}

/** Link compare của GitHub (`/compare/<base>...<head>?expand=1`). */
export function compareUrl(web: string, baseBranch: string, branch: string): string {
  const enc = (b: string): string => b.split('/').map(encodeURIComponent).join('/');
  return `${web}/compare/${enc(baseBranch)}...${enc(branch)}?expand=1`;
}

async function hasLabel(gh: GhClient, cwd: string): Promise<boolean> {
  const r = await gh.run(cwd, ['label', 'list', '--search', AIDEV_LABEL, '--limit', '100', '--json', 'name', '--jq', '.[].name']);
  return ghOk(r) && r.stdout.split('\n').some((l) => l.trim() === AIDEV_LABEL);
}

/**
 * `gh pr create`; mọi lỗi (exit khác 0, không chạy được `gh`, đối số `.cmd` không an toàn…) → null để rơi xuống
 * link compare: `gh` hỏng không làm fail bước (plan F10 §6).
 */
async function ghCreate(gh: GhClient, req: CreatePrRequest, baseOnRemote: boolean): Promise<string | null> {
  try {
    const args = ['pr', 'create', `--head=${req.branch}`, `--title=${req.title}`, '--body-file=-'];
    if (baseOnRemote) args.push(`--base=${req.baseBranch}`);
    if (await hasLabel(gh, req.worktree)) args.push(`--label=${AIDEV_LABEL}`);
    const r = await gh.run(req.worktree, args, { stdin: req.body, timeoutMs: 120_000 });
    const url = r.stdout.trim().split('\n').pop()?.trim() ?? '';
    return ghOk(r) && /^https:\/\/\S+$/.test(url) ? url : null;
  } catch {
    return null;
  }
}

export async function createPr(git: GitClient, gh: GhClient | undefined, req: CreatePrRequest): Promise<{ kind: PrKind; url?: string }> {
  assertOwnBranch(req.branch, req.user);
  const ok = await git.run(req.worktree, ['check-ref-format', `refs/heads/${req.baseBranch}`], { okCodes: [0, 1] });
  if (req.baseBranch.startsWith('-') || ok.exitCode !== 0) throw new WorkspaceError('git_failed', `Branch base không hợp lệ: ${req.baseBranch}`);
  if (!(await hasOrigin(git, req.worktree))) return { kind: 'local' };
  const sig = { signal: req.signal, timeoutMs: 60_000 };
  // Base không có trên remote → bỏ `--base` (gh dùng branch mặc định của repo).
  const baseOnRemote = (await git.out(req.worktree, ['ls-remote', '--heads', 'origin', `refs/heads/${req.baseBranch}`], sig)) !== '';
  if (gh) {
    const url = await ghCreate(gh, req, baseOnRemote);
    if (url !== null) return { kind: 'pr', url };
  }
  const web = webUrlOf(await git.out(req.worktree, ['remote', 'get-url', 'origin']));
  // Remote không phải URL web (vd thư mục bare) → không có link compare; branch đã nằm trên remote.
  return web ? { kind: 'compare', url: compareUrl(web, req.baseBranch, req.branch) } : { kind: 'local' };
}
