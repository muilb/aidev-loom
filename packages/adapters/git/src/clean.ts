// T-08-04: cây sạch cho check (02 §6.4, F08 R1) — `clean -ffdx` trong worktree và mọi submodule đã khởi tạo,
// giữ `cache_dirs`; file đã track bị sửa → `dirty_tree`. Không qua shell (không `submodule foreach`).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AbortSignalLike } from '@aidev/contracts';
import { WorkspaceError, pinGit, type GitClient } from './git.ts';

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

/** `<gitDir>/gitdir` (git ghi lúc `worktree add`) trỏ ngược về file `.git` của `worktree`. */
function backlinkOk(gitDir: string, worktree: string): boolean {
  const file = path.join(gitDir, 'gitdir');
  if (!fs.existsSync(file)) return false;
  const target = realDir(path.resolve(gitDir, fs.readFileSync(file, 'utf8').trim()));
  const own = realDir(path.join(worktree, '.git'));
  return target !== null && own !== null && path.relative(target, own) === '';
}

/**
 * File `commondir` của `gitDir` (đã realpath) trỏ đúng thư mục `.git` chung, đọc file không chạy git. Git đọc
 * `commondir` cả khi ghim `--git-dir` và lấy config, refs, objects từ đó: agent ghi vào đó đường dẫn bản chép của `.git`
 * chung (thêm `filter.*` vào config bản chép) thì vượt qua cả gitdir đã ghim lẫn phần so config. Gitdir worktree liên kết
 * `<common>/worktrees/<tên>` phải trỏ về `<common>`; gitdir khác (submodule trong `modules/`) không được có `commondir`.
 */
export function commonDirOk(gitDir: string): boolean {
  const file = path.join(gitDir, 'commondir');
  const st = fs.lstatSync(file, { throwIfNoEntry: false });
  const linked = path.basename(path.dirname(gitDir)) === 'worktrees';
  if (!st) return !linked;
  if (!linked || !st.isFile() || st.size > 4096) return false;
  const target = realDir(path.resolve(gitDir, fs.readFileSync(file, 'utf8').trim()));
  return target !== null && path.relative(target, path.dirname(path.dirname(gitDir))) === '';
}

/**
 * Gitdir mà git của repo chính đã tạo cho worktree liên kết `worktree` (`<common>/worktrees/<tên>`, có `gitdir` trỏ
 * ngược về cây). Đọc từ repo chính, không từ file `.git` trong cây; gọi lúc vừa tạo worktree, khi agent chưa chạy.
 */
export async function worktreeGitDir(git: GitClient, repo: string, worktree: string, signal?: AbortSignalLike): Promise<string> {
  const common = path.resolve(repo, await git.out(repo, ['rev-parse', '--git-common-dir'], { signal }));
  const base = path.join(common, 'worktrees');
  const names = fs.existsSync(base) ? fs.readdirSync(base) : [];
  for (const name of names) {
    const dir = realDir(path.join(base, name));
    if (dir !== null && backlinkOk(dir, worktree)) return dir;
  }
  throw new WorkspaceError('git_failed', `Không tìm thấy gitdir của worktree ${worktree} trong ${base}`);
}

/** Một cây sẽ bị clean và client git ghim vào gitdir của nó. */
interface TrustedTree {
  dir: string;
  git: GitClient;
}

/**
 * Kiểm mọi cây sẽ bị `clean` trước khi chạy bất kỳ lệnh git nào trong đó, và trả danh sách (gốc trước), mỗi cây kèm
 * client ghim `--git-dir` / `--work-tree`.
 * - Gốc: gitdir lấy từ `gitDir` mà engine nhận lúc tạo worktree, không từ file `.git` trong cây (agent sửa được, trỏ
 *   sang gitdir giả có index / HEAD của agent → "cây sạch" giả). File `.git` trỏ chỗ khác, hay `gitdir` của gitdir đó
 *   không trỏ ngược về cây → từ chối.
 * - Mỗi submodule: thư mục thật trong worktree; file `.git` trỏ tới gitdir nằm trong `modules/` của gitdir cha (git tự
 *   tạo, ngoài worktree). Thư mục `.git` agent tự tạo (có thể đặt `core.fsmonitor`, filter… chạy chương trình) hay file
 *   `.git` trỏ sang checkout khác đều bị từ chối.
 * - Mọi gitdir: file `commondir` (nếu có) phải trỏ đúng thư mục `.git` chung (`commonDirOk`).
 */
async function trustedTrees(git: GitClient, worktree: string, gitDir: string | undefined, signal?: AbortSignalLike): Promise<TrustedTree[]> {
  const rootReal = realDir(worktree);
  if (rootReal === null) throw new WorkspaceError('git_failed', `Không có worktree: ${worktree}`);
  if (gitDir === undefined) throw refuse(worktree, 'chưa có gitdir đã ghim lúc tạo worktree');
  const pinned = realDir(gitDir);
  if (pinned === null || isInside(rootReal, pinned)) throw refuse(worktree, 'gitdir đã ghim không có hoặc nằm trong cây');
  const rootGit = gitfileTarget(worktree);
  if (rootGit === null || path.relative(rootGit, pinned) !== '' || !backlinkOk(pinned, worktree)) {
    throw refuse(worktree, 'file .git không trỏ tới gitdir aidev đã tạo cho worktree này');
  }
  if (!commonDirOk(pinned)) throw refuse(worktree, 'file commondir của gitdir đã ghim không trỏ về thư mục .git chung của repo');
  const trees: TrustedTree[] = [{ dir: worktree, git: pinGit(git, worktree, pinned) }];
  const collect = async (tree: TrustedTree, gitDirOf: string, depth: number): Promise<void> => {
    if (depth >= MAX_SUBMODULE_DEPTH) return;
    const modules = realDir(path.join(gitDirOf, 'modules'));
    for (const rel of await initializedSubmodules(tree.git, tree.dir, signal)) {
      const sub = path.join(tree.dir, rel);
      const subReal = realSubdir(sub, rootReal);
      const subGit = gitfileTarget(sub);
      if (subGit === null || modules === null || subGit === modules || !isInside(modules, subGit) || isInside(rootReal, subGit)) {
        throw refuse(sub, 'gitdir của submodule không nằm trong modules/ của repo cha');
      }
      if (!commonDirOk(subGit)) throw refuse(sub, 'gitdir của submodule có file commondir trỏ sang thư mục .git khác');
      // `git status` của gốc vào submodule theo file `.git` + `core.worktree` của nó: kiểm git nhận đúng thư mục.
      await assertTopLevel(git, sub, subReal, signal);
      const subTree = { dir: sub, git: pinGit(git, sub, subGit) };
      trees.push(subTree);
      await collect(subTree, subGit, depth + 1);
    }
  };
  await collect(trees[0] as TrustedTree, pinned, 0);
  return trees;
}

export interface CleanTreeRequest {
  worktree: string;
  /** Gitdir của worktree, lấy lúc engine tạo nó (`addWorktree` trả `gitDir`). Thiếu → từ chối (không tin file `.git`). */
  gitDir?: string;
  keepDirs: readonly string[];
  /** Thư mục cone nếu worktree tạo sparse (`WorkspaceInfo.sparse`, lưu lúc tạo); không đọc lại từ gitdir. */
  sparse?: readonly string[];
  signal?: AbortSignalLike;
}

/**
 * File đã track mà index đánh assume-unchanged (tag chữ thường của `ls-files -v`) hay skip-worktree (`S`) nhưng vẫn có
 * trên đĩa: `status` và `add -A` bỏ qua chúng, nên agent giấu được nội dung đã sửa (`git update-index`, review #225).
 * File mang cờ mà không có trên đĩa thì `differsFromHead` bắt (thấy là bị xoá).
 */
async function hiddenByIndexFlags(t: TrustedTree, signal?: AbortSignalLike): Promise<string[]> {
  const out = await t.git.out(t.dir, ['ls-files', '-v', '-z'], { signal });
  const hidden: string[] = [];
  for (const rec of out.split('\0')) {
    if (rec.length < 3 || rec[1] !== ' ') continue;
    const tag = rec[0] as string;
    if (tag !== 'S' && tag === tag.toUpperCase()) continue;
    const rel = rec.slice(2);
    if (fs.lstatSync(path.join(t.dir, rel), { throwIfNoEntry: false })) hidden.push(rel);
  }
  return hidden;
}

/**
 * `rel` (đường dẫn `/`) thuộc cone của sparse checkout cone mode với các thư mục `dirs`: file ở gốc, mọi thứ dưới một
 * thư mục cone, file nằm trực tiếp trong thư mục cha của một thư mục cone (như `git sparse-checkout set --cone`).
 */
export function inSparseCone(rel: string, dirs: readonly string[]): boolean {
  const slash = rel.lastIndexOf('/');
  if (slash < 0) return true;
  const parent = rel.slice(0, slash);
  return dirs.some((raw) => {
    const d = raw.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    return rel.startsWith(`${d}/`) || d === parent || d.startsWith(`${parent}/`);
  });
}

/**
 * Cây khác HEAD, so trên một index tạm dựng mới từ HEAD (`GIT_INDEX_FILE` + `read-tree HEAD`), không dùng index thật.
 * Index tạm không có thông tin stat hay cờ nên git phải băm lại mọi file đã track: bắt được file sửa giữ nguyên kích
 * thước và đặt lại mtime cũ (stat khớp index thật → `status` thật bỏ qua) và file mang cờ assume-unchanged /
 * skip-worktree rồi bị xoá (review #225). Submodule chỉ so commit (`dirty`): nội dung bên trong do cây submodule tự so.
 * `sparse` (thư mục cone lưu lúc tạo worktree, không đọc file sparse-checkout agent sửa được): file ngoài cone không có
 * trên đĩa là bình thường, bỏ qua; file ngoài cone có trên đĩa vẫn bị so. Trả các dòng thay đổi (`XY path`).
 */
async function differsFromHead(t: TrustedTree, sparse: readonly string[] | undefined, signal?: AbortSignalLike): Promise<string[]> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-clean-index-'));
  try {
    const env = { GIT_INDEX_FILE: path.join(dir, 'index') };
    await t.git.run(t.dir, ['read-tree', 'HEAD'], { signal, env });
    // `run` (không `out`): `out` cắt khoảng trắng đầu, làm hỏng cột `XY` của bản ghi đầu.
    const { stdout } = await t.git.run(t.dir, ['status', '--porcelain=v1', '-z', '--untracked-files=no', '--ignore-submodules=dirty'], { signal, env });
    return stdout
      .split('\0')
      .filter((rec) => rec.length > 3)
      .filter((rec) => !(sparse && sparse.length > 0 && rec.startsWith(' D ') && !inSparseCone(rec.slice(3), sparse)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Làm sạch cây trước khi chạy check, sao cho cây đúng bằng HEAD (commit sẽ chứa đúng thứ check chạy trên):
 * 1. Kiểm từng cây (`trustedTrees`): gitdir ghim, `commondir`, submodule nằm trong `modules/`.
 * 2. Từ chối file đã track mang cờ assume-unchanged / skip-worktree mà vẫn có trên đĩa (`hiddenByIndexFlags`): git
 *    clean coi chúng là đã track nên không xoá.
 * 3. `status` trên index thật: không có thay đổi staged hay chưa staged (gồm file mới đã `add`).
 * 4. Từng cây so với HEAD trên index tạm (`differsFromHead`): bắt cách giấu qua stat / cờ mà bước 3 bỏ qua.
 * 5. `clean -ffdxq` ở worktree và từng submodule. `-ff` xoá cả repo git lồng (agent tạo `x/.git` để giấu file, spike
 *    S6); `-x` xoá cả file bị ignore; `-e <dir>` giữ `cache_dirs` (cùng mẫu áp trong submodule, vd `node_modules`).
 * Mọi lệnh git chạy với `core.fsmonitor=false` (`safetyConfig`) và ghim `--git-dir` / `--work-tree` (`pinGit`).
 * Bước 4 băm lại toàn bộ file đã track (kể cả qua filter LFS), nên tốn thời gian tỉ lệ với kích thước cây.
 * Worktree sparse: truyền `sparse` (thư mục cone đã lưu lúc tạo); thiếu thì file ngoài cone bị coi là đã xoá → `dirty_tree`.
 *
 * Giả định: gọi sau khi step agent đã kết thúc và cây process của agent đã bị dừng. Giữa bước kiểm và bước `clean`
 * không ai đổi cây; nếu một process tách rời của agent còn sống và đổi thư mục đúng lúc đó, các kiểm trên không chặn được.
 */
export async function cleanTree(git: GitClient, req: CleanTreeRequest): Promise<void> {
  const sig = { signal: req.signal };
  const trees = await trustedTrees(git, req.worktree, req.gitDir, req.signal);
  const root = trees[0] as TrustedTree;
  for (const t of trees) {
    const hidden = await hiddenByIndexFlags(t, req.signal);
    if (hidden.length > 0) throw refuse(t.dir, `file đã track mang cờ assume-unchanged / skip-worktree mà vẫn có trên đĩa: ${hidden.slice(0, 20).join(', ')}`);
  }
  // Chỉ ghi vào thư mục worktree (không đụng phần dùng chung) → không cần khoá repo.
  const dirty = await root.git.out(root.dir, ['status', '--porcelain=v1', '--untracked-files=no', '--ignore-submodules=untracked'], sig);
  if (dirty !== '') throw new WorkspaceError('dirty_tree', `File đã track bị sửa, chưa commit:\n${dirty.slice(0, 2000)}`);
  for (const t of trees) {
    const diff = await differsFromHead(t, t === root ? req.sparse : undefined, req.signal);
    if (diff.length > 0) throw new WorkspaceError('dirty_tree', `Cây khác HEAD (so trên index tạm), chưa commit: ${t.dir}\n${diff.join('\n').slice(0, 2000)}`);
  }
  const keep = req.keepDirs.flatMap((d) => ['-e', d]);
  for (const t of trees) await t.git.run(t.dir, ['clean', '-ffdxq', ...keep], sig);
}
