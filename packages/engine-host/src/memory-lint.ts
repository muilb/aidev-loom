// Lint memory trên git, không cần engine đang chạy: không DB, không `AIDEV_HOME`, không mạng (F15 R21; T-15-13). Dùng cho
// `aidev-cli memory lint` và phần memory của `aidev-cli verify` (T-15-14).
import { commitOf, createDefaultGit, type GitClient, type GitRunOptions, listPathsAt } from '@aidev/adapter-git';
import { createTeamSource, lintStore, type MemoryLintReport } from '@aidev/service-memory';
import { gitMemoryTree } from './memory-tree.ts';

/** `commit_not_found`: `root` không phải repo git, hoặc repo không có commit đó. */
export class MemoryLintError extends Error {
  readonly code = 'commit_not_found';
}

export interface MemoryLintAt extends MemoryLintReport {
  /** Commit đã đọc. */
  sha: string;
}

/** Bản clone thiếu object (`--filter`) thì git tự tải khi đọc: chặn, để thiếu là lỗi chứ không ra mạng. */
const offline = (git: GitClient): GitClient => {
  const env = (o: GitRunOptions | undefined): GitRunOptions => ({ ...o, env: { ...o?.env, GIT_NO_LAZY_FETCH: '1' } });
  return { run: (cwd, args, o) => git.run(cwd, args, env(o)), out: (cwd, args, o) => git.out(cwd, args, env(o)) };
};

/** `ref`: ref hay sha của commit. Không đọc được kho → ném. Mặc định dùng git của máy; chỉ chạy lệnh đọc nên không cần thư mục hook riêng. */
export async function lintMemoryAt(root: string, ref: string, client: GitClient = createDefaultGit().git): Promise<MemoryLintAt> {
  const git = offline(client);
  const notFound = () => new MemoryLintError(`không đọc được commit ${ref} (thư mục không phải repo git, hoặc repo không có commit này)`);
  // Không phải repo git: `commitOf` coi là kho hỏng (`RepoObjectError`), ở đây là "không có commit".
  if ((await git.run(root, ['rev-parse', '--git-dir'], { okCodes: [0, 128] })).exitCode !== 0) throw notFound();
  const sha = await commitOf(git, root, ref);
  if (sha === null) throw notFound();
  return { sha, ...(await lintStore(createTeamSource({ reader: gitMemoryTree(git) }), (r, s) => listPathsAt(git, r, s), { root, configSha: sha })) };
}
