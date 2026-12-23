// Lint memory trên git, không cần engine đang chạy: không DB, không `AIDEV_HOME`, không mạng (F15 R21; T-15-13). Dùng cho
// `aidev-cli memory lint` và phần memory của `aidev-cli verify` (T-15-14).
import { commitOf, createDefaultGit, type GitClient, type GitRunOptions, listPathsAt, type TreeChange, treeChanges } from '@aidev/adapter-git';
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

async function commitAt(git: GitClient, root: string, ref: string): Promise<string> {
  const notFound = () => new MemoryLintError(`không đọc được commit ${ref} (thư mục không phải repo git, hoặc repo không có commit này)`);
  // Không phải repo git: `commitOf` coi là kho hỏng (`RepoObjectError`), ở đây là "không có commit".
  if ((await git.run(root, ['rev-parse', '--git-dir'], { okCodes: [0, 128] })).exitCode !== 0) throw notFound();
  const sha = await commitOf(git, root, ref);
  if (sha === null) throw notFound();
  return sha;
}

const lintAt = async (git: GitClient, root: string, sha: string): Promise<MemoryLintAt> => ({
  sha, ...(await lintStore(createTeamSource({ reader: gitMemoryTree(git) }), (r, s) => listPathsAt(git, r, s), { root, configSha: sha })),
});

/** `ref`: ref hay sha của commit. Không đọc được kho → ném. Mặc định dùng git của máy; chỉ chạy lệnh đọc nên không cần thư mục hook riêng. */
export async function lintMemoryAt(root: string, ref: string, client: GitClient = createDefaultGit().git): Promise<MemoryLintAt> {
  const git = offline(client);
  return lintAt(git, root, await commitAt(git, root, ref));
}

/**
 * Đường dẫn thuộc kho memory. Không phân biệt hoa thường: trên Windows `.Aidev/Memory/x.md` ghi vào đúng kho. Chính `.aidev` hay
 * `.aidev/memory` có trong danh sách khi nó là file, symlink hoặc submodule.
 */
const TOUCHES_MEMORY = /^\.aidev(?:\/memory(?:\/|$)|$)/iu;

export interface MemoryVerify {
  base: string;
  /** Thay đổi ở kho memory giữa cây của base và head. */
  changes: TreeChange[];
  /** Lint ở head; `lint.sha` = head. */
  lint: MemoryLintAt;
}

/**
 * Phần memory của `aidev-cli verify` (01 §6.5; T-15-14). So hai điểm `base..head`: không bỏ sót khác biệt nào so với base và không cần
 * lịch sử giữa hai commit, nhưng nhánh tụt sau base thì thay đổi memory mới ở base cũng được tính. Không đọc đủ được → ném.
 */
export async function verifyMemoryAt(root: string, range: { base: string; head: string }, client: GitClient = createDefaultGit().git): Promise<MemoryVerify> {
  const git = offline(client);
  const base = await commitAt(git, root, range.base);
  const head = await commitAt(git, root, range.head);
  const changes = (await treeChanges(git, root, base, head)).filter((c) => TOUCHES_MEMORY.test(c.path));
  return { base, changes, lint: await lintAt(git, root, head) };
}
