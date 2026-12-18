// Port worktree của lõi (T-10-08, F10 R1, R1d, R1e) nối bằng `adapters/git`: tên branch `aidev/<user>/<seq>-<slug>` (kiểm
// trùng local + remote), worktree `<AIDEV_HOME>/worktrees/<sessionId>` từ đúng `baseSha` đã chốt (khoá repo dùng chung của
// workspace, INV-19; sparse, submodule, LFS). HEAD và file đổi so với `baseSha` (commit + chưa commit) đọc bằng git ghim
// vào `gitDir` lấy lúc tạo (`pinGit`).
import path from 'node:path';
import { type GitClient, type GitWorkspace, createSessionWorktree, pinGit, uncommittedFiles } from '@aidev/adapter-git';
import type { SessionWorktreePort } from '@aidev/kernel';

export interface WorktreePortDeps {
  git: GitClient;
  /** Workspace dùng chung của engine (cùng `RepoMutex`, cùng bộ gộp fetch với tiền kiểm). */
  workspace: Pick<GitWorkspace, 'branchName' | 'addWorktree' | 'commitAll' | 'pushChecked' | 'cleanTree' | 'headSha'>;
  aidevHome: string;
}

/** `<common>/worktrees/<tên>` → `<common>` (gitdir của worktree liên kết do engine tạo). */
const pinned = (git: GitClient, r: { path: string; gitDir: string }): GitClient => pinGit(git, r.path, r.gitDir, path.dirname(path.dirname(r.gitDir)));

export function sessionWorktreePort(d: WorktreePortDeps): SessionWorktreePort {
  return {
    async create({ repo, sessionId, seq, title, workflowId, pin, signal }) {
      const branch = await d.workspace.branchName({ repo, user: pin.user, seq, title, workflowId });
      const wt = await createSessionWorktree(d.git, d.workspace, {
        repo, aidevHome: d.aidevHome, sessionId, branch, startSha: pin.baseSha, signal, ...(pin.sparse ? { sparse: pin.sparse } : {}),
      });
      return { path: wt.path, branch, headSha: wt.headSha, gitDir: wt.gitDir, durationMs: wt.durationMs };
    },
    readHead: (r) => pinned(d.git, r).out(r.path, ['rev-parse', 'HEAD']),
    async changedFiles(r) {
      const files = await uncommittedFiles(pinned(d.git, r), r.path, r.baseSha, '.');
      if (files === null) throw new Error(`không đọc được thay đổi của worktree ${r.path}`);
      return files;
    },
  };
}
