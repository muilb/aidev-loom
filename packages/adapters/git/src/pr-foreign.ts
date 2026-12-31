// Commit có trên PR mà app không đẩy (F10 R8b; T-10-35): ai viết, đổi file nào, có chạm `.aidev/` không. Chỉ đọc kho trên máy;
// bên gọi fetch branch của PR và `origin/<base>` trước.
import { type AbortSignalLike, PR_FEEDBACK_LIMITS, type PrForeignCommits, type PrFeedbackTarget, redactSecrets } from '@aidev/contracts';
import { commitOf } from './fetch.ts';
import { type GitClient, assertFullSha, listAll } from './git.ts';
import { compareTrees, isAncestor } from './proven-diff.ts';
import { provenCommits } from './proven-objects.ts';

/** File mà bước cài đặt hoặc kiểm tra sẽ chạy hay lấy lệnh từ đó: khai báo gói, file cấu hình viết bằng code, script, `.github/`, `.husky/`. */
const FLAGGED = [
  /^\.github\//i,
  /(?:^|\/)\.husky\//i,
  /\.config\.[cm]?[jt]s$/i,
  /\.(?:cmd|bat|ps1|psm1|sh|bash)$/i,
  /(?:^|\/)(?:package\.json|package-lock\.json|npm-shrinkwrap\.json|pnpm-(?:lock|workspace)\.yaml|\.pnpmfile\.[cm]?js|yarn\.lock|\.npmrc|\.yarnrc(?:\.yml)?|composer\.(?:json|lock)|cargo\.(?:toml|lock)|build\.rs|pyproject\.toml|setup\.(?:py|cfg)|requirements[^/]*\.txt|pipfile|gemfile|go\.mod|pom\.xml|build\.gradle(?:\.kts)?|makefile|justfile|directory\.build\.(?:props|targets)|[^/]+\.(?:cs|fs|vb)proj)$/i,
];
export const isFlaggedFile = (path: string): boolean => FLAGGED.some((re) => re.test(path));

const BOT = /\[bot\](?:@users\.noreply\.github\.com)?$/i;

export interface PrForeignRequest {
  repo: string;
  /** Commit cuối của PR trên remote. */
  headSha: string;
  /** Commit app đẩy lần gần nhất. */
  pushedSha: string;
  baseBranch: string;
  signal?: AbortSignalLike;
}

export interface PrForeignResult {
  /** Điều kiện thiếu nhìn từ lịch sử commit (điều kiện 3, 4 của R8b); null = nối tiếp được. */
  newPrReason: Extract<PrFeedbackTarget['newPrReason'], 'pr_commit_missing' | 'pr_history_rewritten' | 'pr_config_changed'> | null;
  foreign: PrForeignCommits | null;
}

interface Listed { sha: string; name: string; bot: boolean }

/** Commit ở `headSha` mà cả commit app đẩy lẫn base đều không có. Đọc từ chính commit, không theo commit-graph của kho. */
async function foreignCommits(git: GitClient, { repo, headSha, pushedSha, baseBranch, signal }: PrForeignRequest): Promise<Listed[]> {
  const base = await commitOf(git, repo, `refs/remotes/origin/${baseBranch}`);
  const args = ['-c', 'core.commitGraph=false', 'rev-list', '--encoding=UTF-8', '--format=%an%x00%ae', headSha, `^${pushedSha}`, ...(base ? [`^${base}`] : []), '--'];
  const { stdout } = await listAll(git, repo, args, { signal });
  return [...stdout.matchAll(/^commit ([0-9a-f]+)\n([^\n]*)\0([^\n]*)$/gm)].map(([, sha = '', name = '', email = '']) => ({
    sha, name: redactSecrets(name.trim()).slice(0, 200) || 'ghost', bot: BOT.test(name.trim()) || BOT.test(email),
  }));
}

/** File các commit đổi. Commit gộp chỉ tính file khác với **mọi** cha, nên "Update branch" không kéo file của base vào. */
async function changedFiles(git: GitClient, repo: string, commits: readonly Listed[], signal?: AbortSignalLike): Promise<string[]> {
  const own = await provenCommits(git, repo, commits.map((c) => c.sha));
  const parents = [...new Set(own.flatMap((c) => c.parents))];
  const trees = new Map((await provenCommits(git, repo, parents)).map((c) => [c.sha, c.tree]));
  const pairs = own.flatMap((c) => (c.parents.length === 0 ? [null] : c.parents.map((p) => trees.get(p) ?? null)).map((before) => ({ before, after: c.tree })));
  const compared = await compareTrees(git, repo, pairs, signal);
  const files = new Set<string>();
  let at = 0;
  for (const c of own) {
    const sides = compared.slice(at, (at += Math.max(1, c.parents.length))).map((o) => new Set(o.changes.map((x) => x.path)));
    for (const path of sides[0] ?? []) if (sides.every((s) => s.has(path))) files.add(path);
  }
  return [...files].sort();
}

/** File đánh dấu luôn có mặt; file thường chỉ lấp cho đủ 300. */
function listFiles(paths: readonly string[]): Pick<PrForeignCommits, 'files' | 'moreFiles'> {
  const flagged = paths.filter(isFlaggedFile).slice(0, PR_FEEDBACK_LIMITS.maxFlaggedFiles);
  const plain = paths.filter((p) => !isFlaggedFile(p)).slice(0, Math.max(0, PR_FEEDBACK_LIMITS.foreignFiles - flagged.length));
  const files = [...flagged.map((path) => ({ path, flagged: true })), ...plain.map((path) => ({ path, flagged: false }))];
  return { files: files.sort((a, b) => (a.path < b.path ? -1 : 1)), moreFiles: paths.length - files.length };
}

export async function readForeignCommits(git: GitClient, req: PrForeignRequest): Promise<PrForeignResult> {
  const { repo, headSha, pushedSha, signal } = req;
  [headSha, pushedSha].forEach((sha) => assertFullSha(sha));
  if (headSha === pushedSha) return { newPrReason: null, foreign: null };
  for (const sha of [headSha, pushedSha]) if ((await commitOf(git, repo, sha)) === null) return { newPrReason: 'pr_commit_missing', foreign: null };
  if (!(await isAncestor(git, repo, pushedSha, headSha, signal))) return { newPrReason: 'pr_history_rewritten', foreign: null };
  const commits = await foreignCommits(git, req);
  if (commits.length === 0) return { newPrReason: null, foreign: null };
  const files = await changedFiles(git, repo, commits, signal);
  const authors = [...new Map(commits.map(({ name, bot }) => [`${bot}\0${name}`, { name, bot }])).values()].slice(0, 100);
  // Không phân biệt hoa thường: trên Windows `.AIDEV/` và `.aidev/` là một thư mục.
  const config = files.some((p) => /^\.aidev(?:\/|$)/i.test(p));
  return { newPrReason: config ? 'pr_config_changed' : null, foreign: { count: commits.length, authors, ...listFiles(files) } };
}
