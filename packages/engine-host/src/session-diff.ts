// `DiffPort` của tab Thay đổi (`session.diff`, F03 R5, T-03-12): đọc diff của worktree session bằng `adapters/git`
// (`readDiff` = `diff --raw` + `--numstat`, `filePatch` = patch một file). Chỉ đọc, không khoá repo (INV-19 chỉ áp lệnh
// ghi). Git chạy với gitdir đã ghim trong `workspace_json` (`pinGit`), không theo file `.git` trong cây mà agent sửa được.
import path from 'node:path';
import { type GitClient, filePatch, pinGit, readDiff, worktreeGitDir } from '@aidev/adapter-git';
import type { Db } from '@aidev/contracts';
import type { DiffPort, DiffViewDeps, DiffWorktree } from '@aidev/service-session-views';
import { policyGlob } from '@aidev/steps';

const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

export interface SessionDiffDeps {
  git: GitClient;
  /** Tìm repo chính của session cũ chưa ghim `gitDir` (`projects.path`). */
  db: Db;
}

/**
 * Repo chính của worktree: project của session có `workspace_json.path` đúng worktree đó. Không đọc file `.git` trong cây.
 */
function projectRepo(db: Db, worktree: string): string {
  const row = db
    .prepare(`SELECT p.path AS repo FROM sessions s JOIN projects p ON p.id = s.project_id
      WHERE s.workspace_json IS NOT NULL AND json_valid(s.workspace_json) AND json_extract(s.workspace_json, '$.path') = ? LIMIT 1`)
    .get<{ repo: string }>(worktree);
  if (!row) throw new Error(`engine-host: không tìm thấy project của worktree ${worktree}`);
  return row.repo;
}

export function sessionDiffPort(d: SessionDiffDeps): DiffPort {
  // Session cũ (`gitDir: null`): lấy lại từ `<common>/worktrees/` của repo chính như lõi, nhớ theo worktree.
  const recovered = new Map<string, Promise<string>>();
  const gitDirOf = (wt: DiffWorktree): Promise<string> => {
    if (wt.gitDir !== null) return Promise.resolve(wt.gitDir);
    let p = recovered.get(wt.worktree);
    if (!p) {
      p = Promise.resolve().then(() => worktreeGitDir(d.git, projectRepo(d.db, wt.worktree), wt.worktree));
      p.catch(() => recovered.delete(wt.worktree));
      recovered.set(wt.worktree, p);
    }
    return p;
  };
  const pinned = async (wt: DiffWorktree): Promise<GitClient> => {
    const gitDir = await gitDirOf(wt);
    // `<common>/worktrees/<tên>` → `<common>` (worktree do engine tạo), như `policy.ts`, `session-git.ts`.
    return pinGit(d.git, wt.worktree, gitDir, path.dirname(path.dirname(gitDir)));
  };
  return {
    async head(wt) {
      const sha = (await (await pinned(wt)).out(wt.worktree, ['rev-parse', '--verify', 'HEAD^{commit}'])).trim();
      if (!SHA.test(sha)) throw new Error(`engine-host: HEAD của worktree ${wt.worktree} không phải sha đầy đủ`);
      return sha;
    },
    async files(wt, from, to) {
      const entries = await readDiff(await pinned(wt), wt.worktree, from, to);
      return entries.map(({ status, path: p, oldPath, oldMode, newMode, added, deleted }) => ({ status, path: p, oldPath, oldMode, newMode, added, deleted }));
    },
    async file(wt, from, to, file, maxBytes) {
      return filePatch(await pinned(wt), wt.worktree, { from, to }, file, maxBytes);
    },
  };
}

/** Phần `diff` của `registerSessionViewHandlers`: port git + glob so cùng cách bước `policy` (`policyGlob` của `steps`). */
export function sessionDiffDeps(d: SessionDiffDeps): DiffViewDeps {
  return { port: sessionDiffPort(d), globs: policyGlob };
}
