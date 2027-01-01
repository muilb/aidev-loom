// Commit dựng thẳng trong kho git (F15 R39): không worktree, không ghi file nào của repo ra đĩa. Liên kết thư mục trong repo vì vậy không dẫn
// chữ đi chỗ khác được, bộ lọc và cách đổi xuống dòng của máy không đổi byte nào, và thư mục đang mở cùng index của dev không bị đụng.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AbortSignalLike, GitIdentity } from '@aidev/contracts';
import { checkIdentity, commitMessage } from './commit.ts';
import { assertFullSha, type GitClient, WorkspaceError } from './git.ts';
import { hasBranch, worktreeEntries } from './half-worktree.ts';
import { filesUnder, isRegular, provenCommit, TREE_MODE } from './proven-objects.ts';
import type { PushCtx } from './push.ts';

export interface TreeCommitRequest {
  repo: string;
  baseSha: string;
  files: readonly { path: string; content: string }[];
  message: string;
  identity: GitIdentity;
  signal?: AbortSignalLike | undefined;
}

const PARALLEL = 8;
const SAFE_PATH = /^(?!\/)(?!.*(?:^|\/)\.{0,2}(?:\/|$))[^\\\0\r\n]+$/;

/**
 * Mỗi đường dẫn ghi được ở commit `sha`: mọi thư mục cha là thư mục thật, chính nó là file thường hoặc chưa có. So từng cấp không phân biệt hoa
 * thường, vì trên Windows và macOS `.Aidev` với `.aidev` là một: thư mục cha chỉ khác chữ hoa cũng bị từ chối.
 */
export async function assertTreePaths(git: GitClient, repo: string, sha: string, paths: readonly string[]): Promise<void> {
  /** Từng cấp của các đường dẫn sẽ ghi, theo chữ thường. */
  const levels = new Map<string, { exact: string; file: boolean }>();
  for (const p of paths) {
    if (!SAFE_PATH.test(p)) throw new WorkspaceError('git_failed', `Đường dẫn không hợp lệ: ${p}`);
    for (const exact of prefixes(p)) levels.set(exact.toLowerCase(), { exact, file: exact === p });
  }
  const { tree } = await provenCommit(git, repo, sha);
  for (const f of await filesUnder(git, repo, { path: '', mode: TREE_MODE, oid: tree })) {
    const own = f.path.slice(1);
    for (const at of prefixes(own)) {
      const level = levels.get(at.toLowerCase());
      if (!level) break;
      const same = at === own ? level.file && isRegular(f) : !level.file;
      if (at !== level.exact || !same) throw new WorkspaceError('git_failed', `Không ghi được "${level.exact}": trong repo, "${at}" là liên kết, submodule, hoặc trùng tên`);
    }
  }
}
/** `a/b/c` → `a`, `a/b`, `a/b/c`. */
const prefixes = (p: string): string[] => p.split('/').map((_, i, parts) => parts.slice(0, i + 1).join('/'));

/** Trả sha của commit mới, cha là `baseSha`, chỉ đổi đúng các file đã cho. Không ký, không hook. */
export async function commitFiles({ git, write }: PushCtx, req: TreeCommitRequest): Promise<string> {
  const { repo, baseSha, files, signal } = req;
  assertFullSha(baseSha, 'baseSha');
  checkIdentity(req.identity);
  await assertTreePaths(git, repo, baseSha, files.map((f) => f.path));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-index-'));
  const own = { signal, env: { GIT_INDEX_FILE: path.join(dir, 'index') } };
  try {
    const oids: string[] = [];
    for (let i = 0; i < files.length; i += PARALLEL) {
      oids.push(...(await Promise.all(files.slice(i, i + PARALLEL).map((f) => git.out(repo, ['hash-object', '-w', '--stdin'], { signal, stdin: f.content })))));
    }
    await git.run(repo, ['read-tree', baseSha], own);
    await git.run(repo, ['update-index', '-z', '--index-info'], { ...own, stdin: files.map((f, i) => `100644 ${oids[i] ?? ''} 0\t${f.path}\0`).join('') });
    const tree = await git.out(repo, ['write-tree'], own);
    const who = ['-c', `user.name=${req.identity.name.trim()}`, '-c', `user.email=${req.identity.email.trim()}`];
    const made = await write(repo, [...who, 'commit-tree', tree, '-p', baseSha, '-F', '-'], { signal, stdin: commitMessage(req.message, []) });
    return made.stdout.trim();
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * Xoá branch app tạo ở commit `sha` mà chưa ai dùng: còn ở đúng commit đó, không branch, tag hay remote nào khác chứa commit, không worktree nào đang mở,
 * và `origin` không có branch cùng tên. Không chắc thì giữ. Trả về true khi branch không còn.
 */
export async function dropUnusedBranch({ git, locked, write }: PushCtx, { repo, branch, sha, signal }: BranchAt): Promise<boolean> {
  assertFullSha(sha);
  const ref = `refs/heads/${branch}`;
  try {
    if (!(await hasBranch(git, repo, branch))) return true;
    // Lần đẩy báo hỏng vẫn có thể đã tới nơi.
    if ((await git.out(repo, ['ls-remote', '--heads', 'origin', ref], { signal, timeoutMs: REMOTE_CHECK_MS })) !== '') return false;
    return await locked(repo, signal, async () => {
      if ((await git.out(repo, ['rev-parse', '--verify', ref], { signal })) !== sha) return false;
      if ((await git.out(repo, ['for-each-ref', '--format=%(refname)', `--contains=${sha}`], { signal })) !== ref) return false;
      if ((await worktreeEntries(git, repo, signal)).some((e) => e.branch === ref || e.head === sha)) return false;
      // Không xoá thẳng ref: `git branch` còn từ chối khi branch đang rebase hay bisect dở.
      await write(repo, ['branch', '-D', branch], { signal });
      return true;
    });
  } catch {
    return false;
  }
}
const REMOTE_CHECK_MS = 5_000;

export interface BranchAt { repo: string; branch: string; sha: string; signal?: AbortSignalLike | undefined }
export async function createBranchAt({ git, locked, write }: PushCtx, { repo, branch, sha, signal }: BranchAt): Promise<void> {
  assertFullSha(sha);
  await git.run(repo, ['check-ref-format', `refs/heads/${branch}`]);
  // Giá trị cũ toàn số 0: git từ chối khi branch đã có.
  await locked(repo, signal, () => write(repo, ['update-ref', `refs/heads/${branch}`, sha, '0'.repeat(sha.length)], { signal }));
}
