// Chỗ config guard phải nhìn (F10 R2b): file cấu hình của worktree và của mọi gitdir submodule, `commondir`, và file `.git`
// quyết định lệnh git của engine đi vào gitdir nào. Phần đọc / so / khôi phục khoá ở `config-guard.ts`.
import fs from 'node:fs';
import path from 'node:path';
import type { AbortSignalLike } from '@aidev/contracts';
import type { ConfigDiff } from './config-result.ts';
import { pinGit, type GitClient } from './git.ts';
import { ModuleDirsError, gitDirsUnder, resolvePointer } from './module-dirs.ts';
import { commonDirOk, rootCommonDir, walkSubmodules, type SubmoduleWalk } from './submodule-links.ts';

/** Khoá nguy hiểm của một file → các giá trị nguyên văn (đúng thứ tự). Khoá `''` = file không đọc được. */
export type RiskyEntries = Record<string, string[]>;

/** Gitdir và thư mục chung (common dir) của cây `dir` theo client `git` (đã ghim hay chưa), đường dẫn tuyệt đối. */
async function gitDirs(git: GitClient, dir: string, signal?: AbortSignalLike): Promise<{ gitDir: string; commonDir: string }> {
  const gitDir = path.normalize(await git.out(dir, ['rev-parse', '--absolute-git-dir'], { signal }));
  const common = await git.out(dir, ['rev-parse', '--git-common-dir'], { signal });
  return { gitDir, commonDir: path.normalize(path.resolve(dir, common)) };
}

/**
 * Các file cấu hình git áp cho worktree và submodule đã khởi tạo (`subs`), cùng thư mục `modules/` của từng gitdir. Gốc
 * dùng `gitDir` đã ghim (không theo file `.git` trong cây).
 */
export async function configLocations(git: GitClient, worktree: string, gitDir: string, subs: SubmoduleWalk['submodules'], signal?: AbortSignalLike): Promise<{ files: string[]; modulesDirs: string[] }> {
  const root = await gitDirs(pinGit(git, worktree, gitDir, rootCommonDir(gitDir)), worktree, signal);
  const all = [root, ...subs.map((s) => ({ gitDir: s.gitDir, commonDir: s.gitDir }))];
  const files = all.flatMap((d) => [path.join(d.commonDir, 'config'), path.join(d.commonDir, 'config.worktree'), path.join(d.gitDir, 'config.worktree')]);
  return { files: [...new Set(files)], modulesDirs: all.map((d) => path.join(d.gitDir, 'modules')) };
}

/** File cấu hình của mọi gitdir dưới các thư mục `modules/`, kể cả gitdir không submodule nào dùng (`config` luôn có tên). */
export const moduleConfigs = (modulesDirs: readonly string[]): string[] =>
  gitDirsUnder(modulesDirs).flatMap((d) => [path.join(d, 'config'), ...[path.join(d, 'config.worktree')].filter((f) => fs.existsSync(f))]);

/**
 * `commondir` của gitdir đã ghim trỏ sai (bản chép `.git` chung có config của agent, review local #225) hay gitdir
 * submodule dưới `modules/` có `commondir` → các thay đổi tương ứng. Git đọc `commondir` cả khi ghim `--git-dir`.
 */
export function commonDirChanges(gitDir: string, modulesDirs: readonly string[]): ConfigDiff[] {
  const out: ConfigDiff[] = [];
  const diff = (file: string): ConfigDiff => ({ file, scope: 'repo', kind: 'commondir', key: 'commondir' });
  let real: string;
  try {
    real = fs.realpathSync.native(gitDir);
  } catch {
    return [diff(path.join(gitDir, 'commondir'))];
  }
  if (!commonDirOk(real, rootCommonDir(real) !== undefined)) out.push(diff(path.join(gitDir, 'commondir')));
  for (const d of gitDirsUnder(modulesDirs)) if (!commonDirOk(d, false)) out.push(diff(path.join(d, 'commondir')));
  return out;
}

/** Ghi lại `commondir` đúng của gitdir worktree (`../..`, như git ghi); xoá `commondir` trong gitdir submodule. */
export function restoreCommonDir(gitDir: string, change: ConfigDiff): void {
  fs.rmSync(change.file, { force: true });
  if (path.normalize(change.file) === path.normalize(path.join(gitDir, 'commondir'))) fs.writeFileSync(change.file, '../..\n');
}

const atGitFile = (file: string): ConfigDiff => ({ file, scope: 'repo', kind: 'file', key: '' });

/**
 * Submodule mà git sẽ vào sai chỗ → thay đổi `file` ở file `.git` của nó: `.git` không trỏ tới gitdir đã liệt kê
 * (`walk.problems`), hay `core.worktree` của gitdir đó là thư mục khác. `read`: khoá nguy hiểm của một file cấu hình.
 */
export async function linkChanges(walk: SubmoduleWalk, read: (file: string) => Promise<RiskyEntries | null> | RiskyEntries | null): Promise<ConfigDiff[]> {
  const out = walk.problems.map((p) => atGitFile(p.file));
  for (const s of walk.submodules) {
    let tree: string | undefined;
    // `config.worktree` đè `config`; không có khoá thì git lấy thư mục chứa file `.git`.
    for (const name of ['config', 'config.worktree']) tree = (await read(path.join(s.gitDir, name)))?.['core.worktree']?.at(-1) ?? tree;
    const real = tree === undefined ? s.real : resolvePointer(s.gitDir, tree);
    if (real === null || path.relative(real, s.real) !== '') out.push(atGitFile(path.join(s.dir, '.git')));
  }
  return out;
}

/** `linkChanges` của trạng thái hiện tại; không liệt kê được hết gitdir → thay đổi ở chỗ không liệt kê được. */
export async function submoduleChanges(git: GitClient, worktree: string, gitDir: string, read: Parameters<typeof linkChanges>[1], signal?: AbortSignalLike): Promise<ConfigDiff[]> {
  let walk: SubmoduleWalk;
  try {
    walk = await walkSubmodules(git, worktree, gitDir, signal);
  } catch (e) {
    if (e instanceof ModuleDirsError) return [atGitFile(e.path)];
    throw e;
  }
  return linkChanges(walk, read);
}
