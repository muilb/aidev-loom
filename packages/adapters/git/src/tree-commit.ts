// Commit dựng thẳng trong kho git (F15 R39): không worktree, không ghi file nào của repo ra đĩa. Liên kết thư mục trong repo vì vậy không dẫn
// chữ đi chỗ khác được, bộ lọc và cách đổi xuống dòng của máy không đổi byte nào, và thư mục đang mở cùng index của dev không bị đụng.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AbortSignalLike, GitIdentity } from '@aidev/contracts';
import { checkIdentity, commitMessage } from './commit.ts';
import { assertFullSha, type GitClient, WorkspaceError } from './git.ts';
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
 * Mỗi đường dẫn ghi được ở commit `sha`: mọi thư mục cha là thư mục thật, chính nó là file thường hoặc chưa có. So không phân biệt hoa thường, vì
 * trên Windows và macOS `.Aidev` với `.aidev` là một.
 */
export async function assertTreePaths(git: GitClient, repo: string, sha: string, paths: readonly string[]): Promise<void> {
  const { tree } = await provenCommit(git, repo, sha);
  const at = new Map<string, { path: string; ok: boolean }>();
  for (const f of await filesUnder(git, repo, { path: '', mode: TREE_MODE, oid: tree })) {
    const p = f.path.slice(1);
    at.set(p.toLowerCase(), { path: p, ok: isRegular(f) });
  }
  for (const p of paths) {
    if (!SAFE_PATH.test(p)) throw new WorkspaceError('git_failed', `Đường dẫn không hợp lệ: ${p}`);
    const parts = p.split('/');
    const parents = parts.slice(1).map((_, i) => at.get(parts.slice(0, i + 1).join('/').toLowerCase()));
    const own = at.get(p.toLowerCase());
    const bad = parents.find((x) => x !== undefined) ?? (own && (!own.ok || own.path !== p) ? own : undefined);
    if (bad) throw new WorkspaceError('git_failed', `Không ghi được "${p}": trong repo, "${bad.path}" là liên kết, submodule, hoặc file khác trùng tên`);
  }
}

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

export async function createBranchAt({ git, locked, write }: PushCtx, { repo, branch, sha, signal }: { repo: string; branch: string; sha: string; signal?: AbortSignalLike | undefined }): Promise<void> {
  assertFullSha(sha);
  await git.run(repo, ['check-ref-format', `refs/heads/${branch}`]);
  // Giá trị cũ toàn số 0: git từ chối khi branch đã có.
  await locked(repo, signal, () => write(repo, ['update-ref', `refs/heads/${branch}`, sha, '0'.repeat(sha.length)], { signal }));
}
