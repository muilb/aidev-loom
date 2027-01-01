// `ctx.git` của lõi (T-10-09, F10 R4–R7) nối `adapters/git`: mỗi lời gọi dựng workspace git ghim vào `gitDir` của
// worktree (lấy lúc engine tạo, `workspace_json`), dùng chung `RepoMutex` của engine (INV-19) và `gh` đã resolve. Không
// tin file `.git` trong cây (agent sửa được): commit, `merge-tree`, push đều đọc đúng repo của session.
import path from 'node:path';
import { type GhClient, type GitClient, type RepoMutex, createGitWorkspace, hasOrigin, type OriginAddress, pinGit, readOrigin } from '@aidev/adapter-git';
import type { ExpectedOrigin } from '@aidev/contracts';
import type { PinnedWorktree, SessionGitPort } from '@aidev/kernel';

export interface SessionGitDeps {
  git: GitClient;
  /** Mutex dùng chung của engine (cùng mutex với workspace tạo worktree). */
  mutex: RepoMutex;
  gh?: GhClient | null | undefined;
  appVersion?: string | undefined;
  /** Địa chỉ `origin` đã ghi nhận lúc tạo session, kiểm ngay trước khi đẩy (F10 R5); vắng = không có gì để so. */
  expectOrigin?: (sessionId: string) => ExpectedOrigin | undefined;
}

/** `<common>/worktrees/<tên>` → `<common>` (gitdir của worktree liên kết do engine tạo). */
const pinnedGit = (git: GitClient, r: PinnedWorktree): GitClient => pinGit(git, r.path, r.gitDir, path.dirname(path.dirname(r.gitDir)));

export const sessionOrigin = (git: GitClient, r: PinnedWorktree): Promise<OriginAddress | null> => readOrigin(pinnedGit(git, r), r.path);

export function sessionGitPort(d: SessionGitDeps): SessionGitPort {
  const pinned = (r: PinnedWorktree): GitClient => pinnedGit(d.git, r);
  const ws = (r: PinnedWorktree) => createGitWorkspace({ git: pinned(r), mutex: d.mutex, ...(d.gh ? { gh: d.gh } : {}) });
  const config = async (r: PinnedWorktree, key: string): Promise<string> => {
    const res = await pinned(r).run(r.path, ['config', '--get', key], { okCodes: [0, 1] });
    return res.exitCode === 0 ? res.stdout.trim() : '';
  };
  return {
    appVersion: d.appVersion,
    async identity(r) {
      const [name, email] = [await config(r, 'user.name'), await config(r, 'user.email')];
      return name !== '' && email !== '' ? { name, email } : null;
    },
    commit: ({ path: worktree, gitDir, message, identity, trailers, baseSha, signal }) =>
      ws({ path: worktree, gitDir }).commit({ worktree, gitDir, message, identity, trailers, baseSha, signal }),
    baseStatus: ({ path: worktree, gitDir, baseRef, baseSha, sha, signal }) =>
      ws({ path: worktree, gitDir }).baseStatus({ worktree, baseRef, baseSha, sha, signal }),
    async push({ path: worktree, gitDir, sessionId, branch, user, checkedSha, lfs, signal }) {
      // Không có remote → không push, PR `local` (R6).
      if (!(await hasOrigin(pinned({ path: worktree, gitDir }), worktree))) return false;
      await ws({ path: worktree, gitDir }).pushChecked({ worktree, remote: 'origin', checkedSha, branch, lfs, user, expectOrigin: d.expectOrigin?.(sessionId), signal });
      return true;
    },
    pushContinued: ({ path: worktree, gitDir, sessionId, continues, user, checkedSha, lfs, signal }) =>
      ws({ path: worktree, gitDir }).pushContinued({ worktree, continues, user, checkedSha, lfs, expectOrigin: d.expectOrigin?.(sessionId), signal }),
    readPrBody: (r) => ws(r).prText.read(r.path, r.prUrl),
    writePrBody: (r) => ws(r).prText.write(r.path, r.prUrl, r.body),
    createPr: ({ path: worktree, gitDir, branch, user, baseBranch, title, body, pr, linkOnly, signal }) =>
      ws({ path: worktree, gitDir }).createPr({ worktree, branch, user, baseBranch, title, body, pr, linkOnly, signal }),
  };
}
