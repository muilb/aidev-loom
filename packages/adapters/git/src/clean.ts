// T-08-04: cây sạch cho check (02 §6.4, F08 R1) — `clean -ffdx` trong worktree và mọi submodule đã khởi tạo,
// giữ `cache_dirs`; file đã track bị sửa → `dirty_tree`. Không qua shell (không `submodule foreach`).
import fs from 'node:fs';
import path from 'node:path';
import type { AbortSignalLike } from '@aidev/contracts';
import { WorkspaceError, type GitClient } from './git.ts';

const GITLINK = '160000';
/** Trần độ sâu submodule lồng nhau (chặn vòng lặp do symlink / cấu hình lạ). */
export const MAX_SUBMODULE_DEPTH = 8;

/** Đường dẫn (tương đối, `/`) của submodule đã khởi tạo trong `dir` (gitlink trong index và có `.git`). */
export async function initializedSubmodules(git: GitClient, dir: string, signal?: AbortSignalLike): Promise<string[]> {
  const out = await git.out(dir, ['ls-files', '--stage', '-z'], { signal });
  const subs: string[] = [];
  for (const rec of out.split('\0')) {
    const tab = rec.indexOf('\t');
    if (tab < 0 || !rec.startsWith(`${GITLINK} `)) continue;
    const rel = rec.slice(tab + 1);
    if (fs.existsSync(path.join(dir, rel, '.git'))) subs.push(rel);
  }
  return subs;
}

/** `child` nằm trong `root` (cả hai đã realpath), kể cả chính `root`. Windows so không phân biệt hoa thường. */
function isInside(root: string, child: string): boolean {
  const rel = path.relative(root, child);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

function realDir(p: string): string | null {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return null;
  }
}

const refuse = (dir: string, why: string): WorkspaceError =>
  new WorkspaceError('dirty_tree', `Không làm sạch '${dir}': ${why}. Cây này có thể trỏ ra ngoài worktree hoặc mang cấu hình git lạ.`);

/** Gitdir (đã realpath) mà file `.git` của `dir` trỏ tới. Đọc file, không chạy git; `.git` là thư mục hay không đọc được → null. */
function gitfileTarget(dir: string): string | null {
  const file = path.join(dir, '.git');
  const st = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!st || !st.isFile() || st.size > 4096) return null;
  const m = /^gitdir: (.+)$/.exec(fs.readFileSync(file, 'utf8').split(/\r?\n/, 1)[0] ?? '');
  return m?.[1] ? realDir(path.resolve(dir, m[1])) : null;
}

/** Thư mục thật (không symlink / junction), đường dẫn thật nằm trong worktree. Trả realpath. */
function realSubdir(dir: string, rootReal: string): string {
  const st = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (!st || st.isSymbolicLink() || !st.isDirectory()) throw refuse(dir, 'không phải thư mục thật (symlink / junction)');
  const real = realDir(dir);
  if (real === null || !isInside(rootReal, real)) throw refuse(dir, 'đường dẫn thật nằm ngoài worktree');
  return real;
}

/** Git nhận đúng `dirReal` làm gốc cây (chặn `core.worktree` trỏ đi nơi khác). */
async function assertTopLevel(git: GitClient, dir: string, dirReal: string, signal?: AbortSignalLike): Promise<void> {
  const top = realDir(await git.out(dir, ['rev-parse', '--show-toplevel'], { signal }));
  if (top === null || path.relative(top, dirReal) !== '') throw refuse(dir, 'git nhận gốc cây khác (core.worktree trỏ ra ngoài)');
}

/**
 * Kiểm mọi cây sẽ bị `clean` trước khi chạy bất kỳ lệnh git nào trong đó, và trả danh sách thư mục (gốc trước).
 * - Gốc: là worktree liên kết (file `.git` trỏ tới gitdir nằm ngoài worktree, nơi agent không ghi). Repo thường
 *   (thư mục `.git` trong cây) bị từ chối: config của nó do agent sửa được.
 * - Mỗi submodule: thư mục thật trong worktree; file `.git` trỏ tới gitdir nằm trong `modules/` của gitdir cha (git tự
 *   tạo, ngoài worktree). Thư mục `.git` agent tự tạo (có thể đặt `core.fsmonitor`, filter… chạy chương trình) hay file
 *   `.git` trỏ sang checkout khác đều bị từ chối.
 */
async function trustedTrees(git: GitClient, worktree: string, signal?: AbortSignalLike): Promise<string[]> {
  const rootReal = realDir(worktree);
  if (rootReal === null) throw new WorkspaceError('git_failed', `Không có worktree: ${worktree}`);
  const rootGit = gitfileTarget(worktree);
  if (rootGit === null || isInside(rootReal, rootGit)) throw refuse(worktree, 'không phải worktree liên kết (gitdir nằm trong cây hoặc file .git lạ)');
  await assertTopLevel(git, worktree, rootReal, signal);
  const dirs = [worktree];
  const collect = async (dir: string, gitDir: string, depth: number): Promise<void> => {
    if (depth >= MAX_SUBMODULE_DEPTH) return;
    const modules = realDir(path.join(gitDir, 'modules'));
    for (const rel of await initializedSubmodules(git, dir, signal)) {
      const sub = path.join(dir, rel);
      const subReal = realSubdir(sub, rootReal);
      const subGit = gitfileTarget(sub);
      if (subGit === null || modules === null || subGit === modules || !isInside(modules, subGit) || isInside(rootReal, subGit)) {
        throw refuse(sub, 'gitdir của submodule không nằm trong modules/ của repo cha');
      }
      await assertTopLevel(git, sub, subReal, signal);
      dirs.push(sub);
      await collect(sub, subGit, depth + 1);
    }
  };
  await collect(worktree, rootGit, 0);
  return dirs;
}

export interface CleanTreeRequest {
  worktree: string;
  keepDirs: readonly string[];
  signal?: AbortSignalLike;
}

/**
 * Làm sạch cây trước khi chạy check: kiểm từng cây (`trustedTrees`), kiểm file đã track (gồm submodule) không bị sửa,
 * rồi `clean -ffdxq` ở worktree và từng submodule. `-ff` xoá cả repo git lồng (agent tạo `x/.git` để giấu file, spike
 * S6); `-x` xoá cả file bị ignore; `-e <dir>` giữ `cache_dirs` (cùng mẫu áp trong submodule, vd `node_modules`).
 * Mọi lệnh git chạy với `core.fsmonitor=false` (`safetyConfig`).
 *
 * Giả định: gọi sau khi step agent đã kết thúc và cây process của agent đã bị dừng. Giữa bước kiểm và bước `clean`
 * không ai đổi cây; nếu một process tách rời của agent còn sống và đổi thư mục đúng lúc đó, các kiểm trên không chặn được.
 */
export async function cleanTree(git: GitClient, req: CleanTreeRequest): Promise<void> {
  const sig = { signal: req.signal };
  const dirs = await trustedTrees(git, req.worktree, req.signal);
  // Chỉ ghi vào thư mục worktree (không đụng phần dùng chung) → không cần khoá repo.
  const dirty = await git.out(req.worktree, ['status', '--porcelain=v1', '--untracked-files=no', '--ignore-submodules=untracked'], sig);
  if (dirty !== '') throw new WorkspaceError('dirty_tree', `File đã track bị sửa, chưa commit:\n${dirty.slice(0, 2000)}`);
  const keep = req.keepDirs.flatMap((d) => ['-e', d]);
  for (const dir of dirs) await git.run(dir, ['clean', '-ffdxq', ...keep], sig);
}
