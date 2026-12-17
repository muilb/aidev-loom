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

/** `child` (đã realpath) nằm trong `root` (đã realpath), kể cả chính `root`. Windows so không phân biệt hoa thường. */
function isInside(root: string, child: string): boolean {
  const rel = path.relative(root, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function realDir(dir: string): string | null {
  try {
    return fs.realpathSync.native(dir);
  } catch {
    return null;
  }
}

/**
 * Trước khi `clean` trong `dir`: `dir` là thư mục thật (không symlink / junction) nằm trong worktree, và git ở đó nhận
 * đúng `dir` làm gốc cây. Chặn agent thay thư mục submodule bằng junction tới checkout thật của dev, hoặc sửa file `.git`
 * trỏ tới gitdir có `core.worktree` ở ngoài: cả hai làm `clean -ffdx` xoá file ngoài worktree.
 */
async function assertOwnTree(git: GitClient, dir: string, rootReal: string, signal?: AbortSignalLike): Promise<void> {
  const refuse = (why: string): WorkspaceError =>
    new WorkspaceError('dirty_tree', `Không làm sạch '${dir}': ${why}. Thư mục này có thể trỏ ra ngoài worktree.`);
  const st = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (!st || st.isSymbolicLink() || !st.isDirectory()) throw refuse('không phải thư mục thật (symlink / junction)');
  const dirReal = realDir(dir);
  if (dirReal === null || !isInside(rootReal, dirReal)) throw refuse('đường dẫn thật nằm ngoài worktree');
  const top = realDir(await git.out(dir, ['rev-parse', '--show-toplevel'], { signal }));
  if (top === null || path.relative(top, dirReal) !== '') throw refuse('git nhận gốc cây khác (file .git hoặc core.worktree trỏ ra ngoài)');
}

export interface CleanTreeRequest {
  worktree: string;
  keepDirs: readonly string[];
  signal?: AbortSignalLike;
}

/**
 * Làm sạch cây trước khi chạy check: kiểm file đã track (gồm submodule) không bị sửa, rồi `clean -ffdxq` ở worktree và
 * đệ quy trong từng submodule. `-ff` xoá cả repo git lồng (agent tạo `x/.git` để giấu file, spike S6); `-x` xoá cả file
 * bị ignore; `-e <dir>` giữ `cache_dirs` (cùng mẫu áp trong submodule, vd `node_modules`).
 */
export async function cleanTree(git: GitClient, req: CleanTreeRequest): Promise<void> {
  const sig = { signal: req.signal };
  const rootReal = realDir(req.worktree);
  if (rootReal === null) throw new WorkspaceError('git_failed', `Không có worktree: ${req.worktree}`);
  await assertOwnTree(git, req.worktree, rootReal, req.signal);
  // Chỉ ghi vào thư mục worktree (không đụng phần dùng chung) → không cần khoá repo.
  const dirty = await git.out(req.worktree, ['status', '--porcelain=v1', '--untracked-files=no', '--ignore-submodules=untracked'], sig);
  if (dirty !== '') throw new WorkspaceError('dirty_tree', `File đã track bị sửa, chưa commit:\n${dirty.slice(0, 2000)}`);
  const keep = req.keepDirs.flatMap((d) => ['-e', d]);
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > 0) await assertOwnTree(git, dir, rootReal, req.signal);
    await git.run(dir, ['clean', '-ffdxq', ...keep], sig);
    if (depth >= MAX_SUBMODULE_DEPTH) return;
    for (const sub of await initializedSubmodules(git, dir, req.signal)) await walk(path.join(dir, sub), depth + 1);
  };
  await walk(req.worktree, 0);
}
