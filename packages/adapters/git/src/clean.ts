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
  // Chỉ ghi vào thư mục worktree (không đụng phần dùng chung) → không cần khoá repo.
  const dirty = await git.out(req.worktree, ['status', '--porcelain=v1', '--untracked-files=no', '--ignore-submodules=untracked'], sig);
  if (dirty !== '') throw new WorkspaceError('dirty_tree', `File đã track bị sửa, chưa commit:\n${dirty.slice(0, 2000)}`);
  const keep = req.keepDirs.flatMap((d) => ['-e', d]);
  const walk = async (dir: string, depth: number): Promise<void> => {
    await git.run(dir, ['clean', '-ffdxq', ...keep], sig);
    if (depth >= MAX_SUBMODULE_DEPTH) return;
    for (const sub of await initializedSubmodules(git, dir, req.signal)) await walk(path.join(dir, sub), depth + 1);
  };
  await walk(req.worktree, 0);
}
