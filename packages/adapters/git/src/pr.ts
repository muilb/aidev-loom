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

/**
 * Link mở PR mới theo dạng của host (review #247 nit 2): host có `gitlab` → trang merge request mới của GitLab;
 * `bitbucket.org` → Bitbucket Cloud; host khác → dạng compare của GitHub (github.com, GitHub Enterprise). Giới hạn:
 * GitLab / Bitbucket tự host dưới tên miền khác sẽ nhận link dạng GitHub, có thể sai.
 */
export function compareUrl(web: string, baseBranch: string, branch: string): string {
  const host = new URL(web).hostname.toLowerCase();
  const q = encodeURIComponent;
  if (host.split('.').some((p) => p === 'gitlab' || p.startsWith('gitlab-'))) {
    return `${web}/-/merge_requests/new?merge_request%5Bsource_branch%5D=${q(branch)}&merge_request%5Btarget_branch%5D=${q(baseBranch)}`;
  }
  if (host === 'bitbucket.org') return `${web}/pull-requests/new?source=${q(branch)}&dest=${q(baseBranch)}`;
  const enc = (b: string): string => b.split('/').map(q).join('/');
  return `${web}/compare/${enc(baseBranch)}...${enc(branch)}?expand=1`;
}

async function hasLabel(gh: GhClient, cwd: string): Promise<boolean> {
  const r = await gh.run(cwd, ['label', 'list', '--search', AIDEV_LABEL, '--limit', '100', '--json', 'name', '--jq', '.[].name']);
  return ghOk(r) && r.stdout.split('\n').some((l) => l.trim() === AIDEV_LABEL);
}

/**
 * `gh pr create`; PR đã mở từ branch này → link PR đó; mọi lỗi khác (exit khác 0, không chạy được `gh`, đối số `.cmd` không an toàn…) → null để rơi xuống
 * link compare: `gh` hỏng không làm fail bước (plan F10 §6).
 */
async function ghCreate(gh: GhClient, req: CreatePrRequest, baseOnRemote: boolean): Promise<string | null> {
  try {
    const args = ['pr', 'create', `--head=${req.branch}`, `--title=${req.title}`, '--body-file=-'];
    if (baseOnRemote) args.push(`--base=${req.baseBranch}`);
    if (await hasLabel(gh, req.worktree)) args.push(`--label=${AIDEV_LABEL}`);
    const r = await gh.run(req.worktree, args, { stdin: req.body, timeoutMs: 120_000 });
    const url = r.stdout.trim().split('\n').pop()?.trim() ?? '';
    if (ghOk(r) && HTTPS_URL.test(url)) return url;
    return await existingPr(gh, req);
  } catch {
    return null;
  }
}

const HTTPS_URL = /^https:\/\/\S+$/;

/**
 * PR đang mở từ branch này (chạy lại bước khi PR đã có: `gh pr create` báo "already exists" và exit khác 0 — review
 * #247 nit 1). Đọc qua `gh pr list` thay vì phân tích câu báo lỗi (đổi theo phiên bản `gh`); bỏ PR từ fork.
 */
async function existingPr(gh: GhClient, req: CreatePrRequest): Promise<string | null> {
  const args = ['pr', 'list', `--head=${req.branch}`, '--state', 'open', '--limit', '10', '--json', 'url,headRefName,isCrossRepository'];
  const r = await gh.run(req.worktree, args, { timeoutMs: 60_000 });
  if (!ghOk(r)) return null;
  const rows: unknown = JSON.parse(r.stdout);
  if (!Array.isArray(rows)) return null;
  const hit = (rows as { url?: unknown; headRefName?: unknown; isCrossRepository?: unknown }[]).find(
    (p) => p.isCrossRepository === false && p.headRefName === req.branch && typeof p.url === 'string' && HTTPS_URL.test(p.url),
  );
  return typeof hit?.url === 'string' ? hit.url : null;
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
