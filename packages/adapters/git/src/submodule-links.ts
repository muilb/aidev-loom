// Submodule đã khởi tạo trong một worktree, và gitdir của từng cái (02 §6.4, F10 R2b). Lệnh git chạy ở cây cha (`status`,
// `diff`, `add`) vào từng submodule theo file `.git` trong cây, nên file đó phải trỏ tới đúng gitdir mà config guard đã
// liệt kê và so cấu hình (`listGitDirs`); không thì cả cây bị từ chối.
import fs from 'node:fs';
import path from 'node:path';
import type { AbortSignalLike } from '@aidev/contracts';
import { WorkspaceError, listAll, pinGit, type GitClient } from './git.ts';
import { gitlinkState } from './gitlink-dir.ts';
import { headTree } from './head-diff.ts';
import { gitfileTarget, listGitDirs, readPointer, realDir, type ModuleGitDir } from './module-dirs.ts';

const GITLINK = '160000';
/** Trần độ sâu submodule lồng nhau (chặn vòng lặp do symlink / cấu hình lạ). */
export const MAX_SUBMODULE_DEPTH = 8;
export const LIST_INDEX = ['ls-files', '--stage', '-z'];

/** Mọi gitlink trong index (`LIST_INDEX`) hoặc trong cây của HEAD (`head`: từ `headTree`; kể cả chưa khởi tạo), kèm sha mà HEAD ghim (null: chỉ có trong index). */
export function submoduleLinks(index: string, head: string | null): Map<string, string | null> {
  const links = new Map<string, string | null>();
  for (const rec of index.split('\0')) {
    const tab = rec.indexOf('\t');
    if (tab >= 0 && rec.startsWith(`${GITLINK} `)) links.set(rec.slice(tab + 1), null);
  }
  for (const rec of (head ?? '').split('\0')) {
    const tab = rec.indexOf('\t');
    const prefix = `${GITLINK} commit `;
    if (tab >= 0 && rec.startsWith(prefix)) links.set(rec.slice(tab + 1), rec.slice(prefix.length, tab));
  }
  return links;
}

/** Gitlink của cây `dir` đọc bằng git (index và HEAD). */
export async function readLinks(git: GitClient, dir: string, signal?: AbortSignalLike): Promise<Map<string, string | null>> {
  const head = await headTree(git, dir, signal);
  return submoduleLinks((await listAll(git, dir, LIST_INDEX, { signal })).stdout, head);
}

/** `child` nằm trong `root` (cả hai đã realpath), kể cả chính `root`. Windows so không phân biệt hoa thường. */
export function isInside(root: string, child: string): boolean {
  const rel = path.relative(root, child);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

const same = (a: string, b: string): boolean => path.relative(a, b) === '';

/**
 * Thư mục chung của gitdir gốc (engine tạo: `<common>/worktrees/<tên>`), suy từ đường dẫn; gitdir khác (repo thường)
 * → `undefined`. Chỉ dùng cho gốc: gitdir submodule có thể nằm dưới `modules/…/worktrees/` (review Duet #225).
 */
export function rootCommonDir(gitDir: string): string | undefined {
  return path.basename(path.dirname(gitDir)) === 'worktrees' ? path.dirname(path.dirname(gitDir)) : undefined;
}

/** `<gitDir>/gitdir` (git ghi lúc `worktree add`) trỏ ngược về file `.git` của `worktree`. */
export function backlinkOk(gitDir: string, worktree: string): boolean {
  const target = readPointer(path.join(gitDir, 'gitdir'), gitDir);
  const own = realDir(path.join(worktree, '.git'));
  return target !== null && own !== null && same(target, own);
}

/**
 * File `commondir` của `gitDir` (đã realpath) trỏ đúng thư mục `.git` chung, đọc file không chạy git. Git đọc
 * `commondir` cả khi ghim `--git-dir` và lấy config, refs, objects từ đó: agent ghi vào đó đường dẫn bản chép của `.git`
 * chung (thêm `filter.*` vào config bản chép) thì vượt qua cả gitdir đã ghim lẫn phần so config.
 * - `linked`: gitdir của worktree liên kết (`<common>/worktrees/<tên>`, chỉ gốc cây do engine tạo) → phải có
 *   `commondir` trỏ về `<common>`.
 * - Gitdir khác (submodule trong `modules/`, kể cả khi tên submodule kết thúc bằng `worktrees/<tên>`) → không được có
 *   `commondir`. Không suy từ tên thư mục cha (review #225).
 */
export function commonDirOk(gitDir: string, linked: boolean): boolean {
  const file = path.join(gitDir, 'commondir');
  if (!fs.lstatSync(file, { throwIfNoEntry: false })) return !linked;
  const target = linked ? readPointer(file, gitDir) : null;
  return target !== null && same(target, path.dirname(path.dirname(gitDir)));
}

/** Các gitdir submodule của một worktree (`gitDir` đã realpath), và những cái đã có submodule dùng. */
export interface LinkCheck {
  rootReal: string;
  gitDirs: readonly ModuleGitDir[];
  used: Set<string>;
}

export const linkCheck = (rootReal: string, gitDir: string): LinkCheck => ({ rootReal, gitDirs: listGitDirs(path.join(gitDir, 'modules')), used: new Set() });

/**
 * Gitdir của submodule ở `sub` (đã có `.git`), cây cha có gitdir `parent`. Đòi: thư mục thật nằm trong worktree; `.git` là
 * file trỏ tới một gitdir trong danh sách, nằm trực tiếp trong `modules/` của gitdir cha; gitdir đó không có `commondir` và
 * chưa submodule nào khác dùng. Không thì trả lý do.
 */
export function openSubmodule(c: LinkCheck, sub: string, parent: string): { gitDir: string; real: string } | { why: string } {
  const st = fs.lstatSync(sub, { throwIfNoEntry: false });
  if (!st || st.isSymbolicLink() || !st.isDirectory()) return { why: 'không phải thư mục thật (symlink / junction)' };
  const real = realDir(sub);
  if (real === null || !isInside(c.rootReal, real)) return { why: 'đường dẫn thật nằm ngoài worktree' };
  const target = gitfileTarget(sub);
  const own = target === null ? undefined : c.gitDirs.find((g) => same(g.path, target) && same(g.parent, parent));
  if (own === undefined || isInside(c.rootReal, own.path)) return { why: 'gitdir của submodule không nằm trong modules/ của repo cha' };
  if (!commonDirOk(own.path, false)) return { why: 'gitdir của submodule có file commondir trỏ sang thư mục .git khác' };
  if (c.used.has(own.path)) return { why: 'gitdir của submodule đã được một submodule khác dùng' };
  c.used.add(own.path);
  return { gitDir: own.path, real };
}

export interface OpenedSubmodule {
  dir: string;
  real: string;
  gitDir: string;
}

export interface SubmoduleWalk {
  submodules: OpenedSubmodule[];
  /** File `.git` (của gốc hay submodule) mà lệnh git không được đi theo, kèm lý do. */
  problems: { file: string; why: string }[];
}

/** Số submodule đọc cùng lúc. */
const PARALLEL = 8;

/** `fn` cho từng mục, tối đa `PARALLEL` lần gọi cùng lúc; có lỗi thì vẫn chờ các lần gọi cùng đợt xong rồi mới ném. */
async function inParallel<T, R>(items: readonly T[], fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += PARALLEL) {
    for (const r of await Promise.allSettled(items.slice(i, i + PARALLEL).map(fn))) {
      if (r.status === 'rejected') throw r.reason;
      out.push(r.value);
    }
  }
  return out;
}

/**
 * Đi qua mọi submodule đã khởi tạo của worktree (đệ quy, gitlink trong index hoặc HEAD). Chỉ chạy `ls-files` / `ls-tree`
 * ghim vào gitdir đã kiểm, không để git tự theo file `.git` nào. Gốc là worktree liên kết thì file `.git` của nó cũng phải
 * trỏ đúng `gitDir`.
 */
export async function walkSubmodules(git: GitClient, worktree: string, gitDir: string, signal?: AbortSignalLike): Promise<SubmoduleWalk> {
  const out: SubmoduleWalk = { submodules: [], problems: [] };
  const rootReal = realDir(worktree);
  const top = realDir(gitDir);
  if (rootReal === null || top === null) throw new WorkspaceError('git_failed', `Không có worktree hay gitdir của nó: ${worktree}`);
  const bad = (dir: string, why: string): void => void out.problems.push({ file: path.join(dir, '.git'), why });
  const common = rootCommonDir(top);
  const own = common === undefined ? top : gitfileTarget(worktree);
  if (own === null || !same(own, top)) bad(worktree, 'file .git không trỏ tới gitdir aidev đã tạo cho worktree này');
  const check = linkCheck(rootReal, top);
  let level = [{ client: pinGit(git, worktree, top, common), dir: worktree, gitDir: top }];
  for (let depth = 0; level.length > 0; depth++) {
    const next: typeof level = [];
    const links = await inParallel(level, (t) => readLinks(t.client, t.dir, signal));
    for (const [i, tree] of level.entries()) {
      for (const rel of links[i]?.keys() ?? []) {
        const sub = path.join(tree.dir, rel);
        const state = gitlinkState(tree.dir, rel);
        if (state === 'unchecked') bad(sub, 'không kiểm được thư mục của submodule');
        if (state !== 'initialized') continue;
        const opened = depth >= MAX_SUBMODULE_DEPTH ? { why: `submodule lồng quá ${MAX_SUBMODULE_DEPTH} cấp` } : openSubmodule(check, sub, tree.gitDir);
        if ('why' in opened) {
          bad(sub, opened.why);
          continue;
        }
        out.submodules.push({ dir: sub, ...opened });
        next.push({ client: pinGit(git, sub, opened.gitDir), dir: sub, gitDir: opened.gitDir });
      }
    }
    level = next;
  }
  return out;
}

/** Trước một lệnh git của engine có thể vào submodule (`status`, `diff` trên worktree): mọi submodule phải qua `walkSubmodules`. */
export async function assertSubmodulesSafe(git: GitClient, worktree: string, gitDir: string, signal?: AbortSignalLike): Promise<void> {
  const [bad] = (await walkSubmodules(git, worktree, gitDir, signal)).problems;
  if (bad) throw new WorkspaceError('dirty_tree', `Không chạy git trên '${worktree}': ${bad.file}: ${bad.why}. Sửa hoặc xoá thư mục submodule đó rồi thử lại; chỉ cần gỡ worktree thì chạy: git worktree remove --force "${worktree}"`);
}
