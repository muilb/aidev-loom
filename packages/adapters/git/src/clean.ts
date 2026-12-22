// T-08-04: cây sạch cho check (02 §6.4, F08 R1) — `clean -ffdx` trong worktree và mọi submodule đã khởi tạo,
// giữ `cache_dirs`; file đã track bị sửa → `dirty_tree`. Không qua shell (không `submodule foreach`).
import fs from 'node:fs';
import path from 'node:path';
import type { AbortSignalLike } from '@aidev/contracts';
import { diffWithAttributes } from './attributes.ts';
import { WorkspaceError, listAll, pinGit, type GitClient } from './git.ts';
import { entryAt, gitlinkState } from './gitlink-dir.ts';
import { FULL_INDEX, diffFromHead, headTree, provenHeadTree } from './head-diff.ts';
import { commitTree, decodeUtf8, sameStage } from './tree-hash.ts';

const GITLINK = '160000';
/** Trần độ sâu submodule lồng nhau (chặn vòng lặp do symlink / cấu hình lạ). */
export const MAX_SUBMODULE_DEPTH = 8;

/**
 * Đường dẫn (tương đối, `/`) của submodule đã khởi tạo trong `dir`: gitlink trong index hoặc trong cây của HEAD, và có
 * `.git`. Lấy cả HEAD vì agent gỡ được gitlink khỏi index (`update-index --force-remove`, `rm --cached`) để bước kiểm bỏ
 * sót, rồi `add -A` thêm lại (review Duet #225). Không đọc `.gitmodules` (agent sửa được, và gitlink mới vẫn bị kiểm lại
 * sau `add -A`, xem `assertCommitSafe`).
 */
export async function initializedSubmodules(git: GitClient, dir: string, signal?: AbortSignalLike): Promise<string[]> {
  const head = await headTree(git, dir, signal);
  return [...submoduleLinks((await listAll(git, dir, LIST_INDEX, { signal })).stdout, head).keys()].filter((rel) => fs.existsSync(path.join(dir, rel, '.git')));
}

const LIST_INDEX = ['ls-files', '--stage', '-z'];

/** Mọi gitlink trong index (`LIST_INDEX`) hoặc trong cây của HEAD (`head`: từ `headTree`; kể cả chưa khởi tạo), kèm sha mà HEAD ghim (null: chỉ có trong index). */
function submoduleLinks(index: string, head: string | null): Map<string, string | null> {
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

/**
 * Commit mà đúng ref `HEAD` của gitdir trỏ tới; HEAD không phân giải được hay không phải commit → null. Không dùng `rev-parse HEAD`: khi HEAD hỏng nó
 * tìm tiếp `refs/tags/HEAD`, `refs/heads/HEAD`…, là ref agent tạo được. Qua được bước này thì chữ `HEAD` trong các lệnh git
 * sau là HEAD thật. Khi làm sạch, nội dung commit phải đúng mã băm, và trả kèm oid cây ghi trong đó (`tree`).
 */
async function realHead(git: GitClient, dir: string, action: Action, signal?: AbortSignalLike): Promise<{ sha: string; tree?: string } | null> {
  const res = await git.run(dir, ['show-ref', '--verify', '--hash', 'HEAD'], { signal, okCodes: [0, 1, 128] });
  if (res.exitCode !== 0) return null;
  const sha = res.stdout.trim();
  if (action === 'commit') return (await git.out(dir, ['cat-file', '-t', sha], { signal })) === 'commit' ? { sha } : null;
  const body = await git.run(dir, ['cat-file', 'commit', sha], { signal, okCodes: [0, 128], stdoutEncoding: 'latin1' });
  const tree = body.exitCode === 0 && !body.truncated ? commitTree(sha, body.stdout) : null;
  return tree === null ? null : { sha, tree };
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

/** Việc bị từ chối: làm sạch cây (`cleanTree`) hay `add -A` + commit (`assertCommitSafe`). */
type Action = 'clean' | 'commit';

const refuse = (dir: string, why: string, action: Action = 'clean'): WorkspaceError =>
  new WorkspaceError(
    'dirty_tree',
    `${action === 'clean' ? 'Không làm sạch' : 'Không commit'} '${dir}': ${why}. Cây này có thể trỏ ra ngoài worktree hoặc mang cấu hình git lạ.`,
  );

/** Gitdir (đã realpath) mà file `.git` của `dir` trỏ tới. Đọc file, không chạy git; `.git` là thư mục hay không đọc được → null. */
function gitfileTarget(dir: string): string | null {
  const file = path.join(dir, '.git');
  const st = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!st || !st.isFile() || st.size > 4096) return null;
  const m = /^gitdir: (.+)$/.exec(fs.readFileSync(file, 'utf8').split(/\r?\n/, 1)[0] ?? '');
  return m?.[1] ? realDir(path.resolve(dir, m[1])) : null;
}

/** Thư mục thật (không symlink / junction), đường dẫn thật nằm trong worktree. Trả realpath. */
function realSubdir(dir: string, rootReal: string, action: Action): string {
  const st = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (!st || st.isSymbolicLink() || !st.isDirectory()) throw refuse(dir, 'không phải thư mục thật (symlink / junction)', action);
  const real = realDir(dir);
  if (real === null || !isInside(rootReal, real)) throw refuse(dir, 'đường dẫn thật nằm ngoài worktree', action);
  return real;
}

/** Git nhận đúng `dirReal` làm gốc cây (chặn `core.worktree` trỏ đi nơi khác). */
/** Git nhận đúng `dirReal` làm gốc cây (chặn `core.worktree` trỏ đi nơi khác). */
async function assertTopLevel(git: GitClient, dir: string, dirReal: string, action: Action, signal?: AbortSignalLike): Promise<void> {
  const top = realDir(await git.out(dir, ['rev-parse', '--show-toplevel'], { signal }));
  if (top === null || path.relative(top, dirReal) !== '') throw refuse(dir, 'git nhận gốc cây khác (core.worktree trỏ ra ngoài)', action);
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
 * chung (thêm `filter.*` vào config bản chép) thì vượt qua cả gitdir đã ghim lẫn phần so config.
 * - `linked`: gitdir của worktree liên kết (`<common>/worktrees/<tên>`, chỉ gốc cây do engine tạo) → phải có
 *   `commondir` trỏ về `<common>`.
 * - Gitdir khác (submodule trong `modules/`, kể cả khi tên submodule kết thúc bằng `worktrees/<tên>`) → không được có
 *   `commondir`. Không suy từ tên thư mục cha (review #225).
 */
export function commonDirOk(gitDir: string, linked: boolean): boolean {
  const file = path.join(gitDir, 'commondir');
  const st = fs.lstatSync(file, { throwIfNoEntry: false });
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
  /** Oid cây ghi trong commit HEAD, đã kiểm mã băm (`realHead`); chỉ có khi làm sạch. */
  treeOid?: string | undefined;
  /** Đọc lúc tìm submodule, chỉ khi làm sạch (`readClean`). */
  lists?: { head: string; stage: string; index: string };
}

/**
 * Danh sách file của HEAD đã chứng minh bằng mã băm (`head`, và `stage` dạng `ls-files --stage`), và index thật (`index`,
 * chưa so với HEAD). `stage` và `index` là latin1 để so đúng từng byte đường dẫn.
 */
async function readClean(t: TrustedTree, signal?: AbortSignalLike): Promise<NonNullable<TrustedTree['lists']>> {
  const proven = t.treeOid === undefined ? null : await provenHeadTree(t.git, t.dir, t.treeOid, signal);
  if (proven === null) throw refuse(t.dir, 'nội dung cây của HEAD trong kho object không đọc được hoặc không khớp mã băm');
  const index = (await listAll(t.git, t.dir, [...FULL_INDEX, ...LIST_INDEX], { signal, stdoutEncoding: 'latin1' })).stdout;
  return { head: decodeUtf8(proven.files), stage: proven.stage, index };
}

/** Gitlink của một cây (`submoduleLinks`); làm sạch thì lấy từ danh sách đã chứng minh và giữ các danh sách đó trong `t`. */
async function treeLinks(t: TrustedTree, action: Action, signal?: AbortSignalLike): Promise<Map<string, string | null>> {
  if (action === 'clean') {
    t.lists = await readClean(t, signal);
    return submoduleLinks(decodeUtf8(t.lists.index), t.lists.head);
  }
  const head = await headTree(t.git, t.dir, signal);
  return submoduleLinks((await listAll(t.git, t.dir, LIST_INDEX, { signal })).stdout, head);
}

/**
 * Kiểm mọi cây sẽ bị `clean` (hay `add -A`) trước khi chạy bất kỳ lệnh git nào trong đó, và trả danh sách (gốc trước),
 * mỗi cây kèm client ghim `--git-dir` / `--work-tree`.
 * - Gốc: gitdir lấy từ `gitDir` mà engine nhận lúc tạo worktree, không từ file `.git` trong cây (agent sửa được, trỏ
 *   sang gitdir giả có index / HEAD của agent → "cây sạch" giả). File `.git` trỏ chỗ khác, hay `gitdir` của gitdir đó
 *   không trỏ ngược về cây → từ chối.
 * - Submodule: xem `submoduleTrees`.
 * - Mọi gitdir: file `commondir` đúng như `commonDirOk`.
 */
async function trustedTrees(
  git: GitClient,
  worktree: string,
  gitDir: string | undefined,
  action: Action,
  signal?: AbortSignalLike,
): Promise<TrustedTree[]> {
  const rootReal = realDir(worktree);
  if (rootReal === null) throw new WorkspaceError('git_failed', `Không có worktree: ${worktree}`);
  if (gitDir === undefined) throw refuse(worktree, 'chưa có gitdir đã ghim lúc tạo worktree', action);
  const pinned = realDir(gitDir);
  if (pinned === null || isInside(rootReal, pinned)) throw refuse(worktree, 'gitdir đã ghim không có hoặc nằm trong cây', action);
  const rootGit = gitfileTarget(worktree);
  if (rootGit === null || path.relative(rootGit, pinned) !== '' || !backlinkOk(pinned, worktree)) {
    throw refuse(worktree, 'file .git không trỏ tới gitdir aidev đã tạo cho worktree này', action);
  }
  if (!commonDirOk(pinned, true)) {
    throw refuse(worktree, 'file commondir của gitdir đã ghim không trỏ về thư mục .git chung của repo', action);
  }
  // Gitdir đã ghim luôn là `<common>/worktrees/<tên>` (worktreeGitDir): thư mục chung suy từ đường dẫn, không từ file.
  const root: TrustedTree = { dir: worktree, git: pinGit(git, worktree, pinned, path.dirname(path.dirname(pinned))) };
  if (action === 'clean') {
    const head = await realHead(root.git, root.dir, action, signal);
    if (head === null) throw refuse(worktree, 'HEAD của worktree không trỏ tới commit nào', action);
    root.treeOid = head.tree;
  }
  return [root, ...(await submoduleTrees(git, root, pinned, rootReal, action, signal))];
}

/**
 * Mọi submodule đã khởi tạo dưới `root` (đệ quy, tới `MAX_SUBMODULE_DEPTH`): thư mục thật trong worktree; file `.git`
 * trỏ tới gitdir nằm trong `modules/` của gitdir cha (git tự tạo, ngoài worktree); gitdir không có `commondir`; git
 * nhận đúng thư mục làm gốc cây; HEAD trỏ tới commit có thật, và khi làm sạch thì đúng commit mà HEAD của cây cha ghim
 * (check phải chạy trên thứ PR ghim). Thư mục `.git` agent tự tạo (có thể đặt `core.fsmonitor`, `filter.*`… chạy chương
 * trình) hay file `.git` trỏ sang checkout khác đều bị từ chối.
 */
async function submoduleTrees(
  git: GitClient,
  root: TrustedTree,
  rootGitDir: string,
  rootReal: string,
  action: Action,
  signal?: AbortSignalLike,
): Promise<TrustedTree[]> {
  const trees: TrustedTree[] = [];
  const collect = async (tree: TrustedTree, gitDirOf: string, depth: number): Promise<void> => {
    const links = await treeLinks(tree, action, signal);
    if (depth >= MAX_SUBMODULE_DEPTH) {
      if (action === 'clean' && links.size > 0) throw refuse(tree.dir, `submodule lồng quá ${MAX_SUBMODULE_DEPTH} cấp`, action);
      return;
    }
    const modules = realDir(path.join(gitDirOf, 'modules'));
    for (const [rel, pinnedSha] of links) {
      const sub = path.join(tree.dir, rel);
      const state = gitlinkState(tree.dir, rel);
      if (state !== 'initialized') {
        if (action === 'clean' && state === 'unknown') throw refuse(sub, 'submodule không có .git (hoặc không đọc được) mà thư mục không rỗng; xoá thư mục đó hoặc chạy `git submodule update --init`', action);
        continue;
      }
      const subReal = realSubdir(sub, rootReal, action);
      const subGit = gitfileTarget(sub);
      if (subGit === null || modules === null || subGit === modules || !isInside(modules, subGit) || isInside(rootReal, subGit)) {
        throw refuse(sub, 'gitdir của submodule không nằm trong modules/ của repo cha', action);
      }
      if (!commonDirOk(subGit, false)) throw refuse(sub, 'gitdir của submodule có file commondir trỏ sang thư mục .git khác', action);
      // `git status` / `add -A` của gốc vào submodule theo file `.git` + `core.worktree` của nó: kiểm git nhận đúng thư mục.
      await assertTopLevel(git, sub, subReal, action, signal);
      const subTree: TrustedTree = { dir: sub, git: pinGit(git, sub, subGit) };
      const head = await realHead(subTree.git, sub, action, signal);
      if (head === null) throw refuse(sub, 'HEAD của submodule không trỏ tới commit nào', action);
      if (action === 'clean' && head.sha !== pinnedSha) throw refuse(sub, 'submodule không ở commit mà repo cha ghim', action);
      subTree.treeOid = head.tree;
      trees.push(subTree);
      await collect(subTree, subGit, depth + 1);
    }
  };
  await collect(root, rootGitDir, 0);
  return trees;
}

/**
 * Kiểm trước `add -A` của commit (`commitAll`, `commit` của session), và kiểm lại sau `add -A`, trước `commit`.
 * `git add -A` ở gốc hỏi trạng thái từng submodule bằng một process git chạy trong submodule, theo file / thư mục `.git` trong đó: agent thay `.git` của submodule bằng
 * thư mục có `filter.<x>.clean` + `.gitattributes` rồi sửa file giữ nguyên kích thước → lệnh của agent chạy ngoài
 * sandbox (review Duet #225). Cùng phép kiểm như `cleanTree`:
 * - Có `gitDir` (engine nhận lúc tạo worktree): kiểm cả gốc (`trustedTrees`).
 * - Không có (S6 `commitAll` cũ, checkout không do engine tạo): gốc không kiểm được; chỉ kiểm submodule so với gitdir mà
 *   git báo cho gốc. Lệnh commit của session phải truyền `gitDir`.
 * Từ chối → `dirty_tree`. Lần kiểm trước `add` thấy gitlink trong index và HEAD; agent tạo repo lồng mới (hay gitlink
 * mà cả hai đều không có) thì `add -A` thêm gitlink vào index, nên bên gọi kiểm lại sau `add -A` để `commit` không chạy
 * trên cây đó. Bị từ chối ở lần sau thì index giữ nguyên phần `add` đã ghi (không commit).
 */
export async function assertCommitSafe(git: GitClient, worktree: string, gitDir: string | undefined, signal?: AbortSignalLike): Promise<void> {
  if (gitDir !== undefined) {
    await trustedTrees(git, worktree, gitDir, 'commit', signal);
    return;
  }
  const rootReal = realDir(worktree);
  if (rootReal === null) throw new WorkspaceError('git_failed', `Không có worktree: ${worktree}`);
  const rootGitDir = realDir(await git.out(worktree, ['rev-parse', '--absolute-git-dir'], { signal }));
  if (rootGitDir === null) throw refuse(worktree, 'không đọc được gitdir của gốc', 'commit');
  await submoduleTrees(git, { dir: worktree, git }, rootGitDir, rootReal, 'commit', signal);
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
 * File mang cờ mà không có trên đĩa thì `differsFromHead` bắt (thấy là bị xoá). Không đọc được (quyền, I/O) → coi như có.
 */
async function hiddenByIndexFlags(t: TrustedTree, signal?: AbortSignalLike): Promise<string[]> {
  const { stdout: out } = await listAll(t.git, t.dir, ['ls-files', '-v', '-z'], { signal });
  const hidden: string[] = [];
  for (const rec of out.split('\0')) {
    if (rec.length < 3 || rec[1] !== ' ') continue;
    const tag = rec[0] as string;
    if (tag !== 'S' && tag === tag.toUpperCase()) continue;
    const rel = rec.slice(2);
    if (entryAt(path.join(t.dir, rel)) !== null) hidden.push(rel);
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
 * Cây khác HEAD, so trên index tạm dựng mới từ HEAD (`diffFromHead`), không dùng index thật. Index tạm không có thông
 * tin stat hay cờ nên git phải băm lại mọi file đã track: bắt được file sửa giữ nguyên kích thước và đặt lại mtime cũ
 * (stat khớp index thật → `status` thật bỏ qua) và file mang cờ assume-unchanged / skip-worktree rồi bị xoá (review
 * #225). Submodule chỉ so commit (`dirty`): nội dung bên trong do cây submodule tự so.
 * `sparse` (thư mục cone lưu lúc tạo worktree, không đọc file sparse-checkout agent sửa được): file ngoài cone không có
 * trên đĩa là bình thường, bỏ qua; file ngoài cone có trên đĩa vẫn bị so. Trả các dòng thay đổi (`XY path`).
 */
function differsFromHead(t: TrustedTree, sparse: readonly string[] | undefined, signal?: AbortSignalLike): Promise<string[]> {
  const cone = sparse && sparse.length > 0 ? sparse : undefined;
  const ignore = cone && ((rec: string): boolean => rec.startsWith(' D ') && !inSparseCone(rec.slice(3), cone));
  return diffFromHead(t.git, t.dir, { tree: t.lists?.head, stage: t.lists?.stage, ignore, signal });
}

/**
 * Làm sạch cây trước khi chạy check, sao cho cây đúng bằng HEAD (commit sẽ chứa đúng thứ check chạy trên):
 * 1. Kiểm từng cây (`trustedTrees`): gitdir ghim, `commondir`, HEAD trỏ tới commit có thật, submodule nằm trong `modules/`
 *    và ở đúng commit mà cây cha ghim. Commit và mọi tree của nó được băm lại (`provenHeadTree`): git không tự băm khi đọc.
 * 2. Từ chối file đã track mang cờ assume-unchanged / skip-worktree mà vẫn có trên đĩa (`hiddenByIndexFlags`): git
 *    clean coi chúng là đã track nên không xoá.
 * 3. `status` trên index thật của từng cây: không có thay đổi staged hay chưa staged (gồm file mới đã `add`). Rồi index phải
 *    có đúng các mục của danh sách đã chứng minh: `status` dựa vào kho object và phần đệm trong index, còn `clean` giữ mọi
 *    file có trong index.
 * 4. Từng cây so với HEAD trên index tạm (`differsFromHead`): bắt cách giấu qua stat / cờ mà bước 3 bỏ qua. Git so sau khi
 *    chuyển đổi theo thuộc tính, nên kiểm cả thuộc tính của cây (`diffWithAttributes`).
 * 5. `clean -ffdxq` ở worktree và từng submodule. `-ff` xoá cả repo git lồng (agent tạo `x/.git` để giấu file, spike
 *    S6); `-x` xoá cả file bị ignore; `-e <dir>` giữ `cache_dirs` (cùng mẫu áp trong submodule, vd `node_modules`).
 * Mọi lệnh git chạy với `core.fsmonitor=false` (`safetyConfig`) và ghim `--git-dir` / `--work-tree` (`pinGit`).
 * Bước 4 băm lại toàn bộ file đã track (kể cả qua filter LFS), nên tốn thời gian tỉ lệ với kích thước cây; phần băm
 * chia cho nhiều process git (T-08-14).
 * Worktree sparse: truyền `sparse` (thư mục cone đã lưu lúc tạo); thiếu thì file ngoài cone bị coi là đã xoá → `dirty_tree`.
 *
 * Giả định: gọi sau khi step agent đã kết thúc và cây process của agent đã bị dừng. Giữa bước kiểm và bước `clean`
 * không ai đổi cây; nếu một process tách rời của agent còn sống và đổi thư mục đúng lúc đó, các kiểm trên không chặn được.
 */
export async function cleanTree(git: GitClient, req: CleanTreeRequest): Promise<void> {
  const sig = { signal: req.signal };
  const trees = await trustedTrees(git, req.worktree, req.gitDir, 'clean', req.signal);
  const root = trees[0] as TrustedTree;
  for (const t of trees) {
    const hidden = await hiddenByIndexFlags(t, req.signal);
    if (hidden.length > 0) throw refuse(t.dir, `file đã track mang cờ assume-unchanged / skip-worktree mà vẫn có trên đĩa: ${hidden.slice(0, 20).join(', ')}`);
  }
  // Chỉ ghi vào thư mục worktree (không đụng phần dùng chung) → không cần khoá repo.
  // Từng cây, không chỉ gốc: config `submodule.<tên>.ignore` làm `status` ở cây cha không báo thay đổi bên trong.
  for (const t of trees) {
    const dirty = await t.git.out(t.dir, [...FULL_INDEX, 'status', '--porcelain=v1', '--untracked-files=no', '--ignore-submodules=untracked'], sig);
    if (dirty !== '') throw new WorkspaceError('dirty_tree', `File đã track bị sửa, chưa commit${t === root ? '' : ` (${t.dir})`}:\n${dirty.slice(0, 2000)}`);
    if (t.lists === undefined || !sameStage(t.lists.index, t.lists.stage)) throw refuse(t.dir, 'index của git không khớp danh sách file của HEAD');
  }
  for (const t of trees) {
    const compare = (): Promise<string[]> => differsFromHead(t, t === root ? req.sparse : undefined, req.signal);
    const diff = await diffWithAttributes(t.git, t.dir, t.lists?.stage ?? '', compare, req.signal);
    if (diff.length > 0) throw new WorkspaceError('dirty_tree', `Cây khác HEAD (so trên index tạm), chưa commit: ${t.dir}\n${diff.join('\n').slice(0, 2000)}`);
  }
  const keep = req.keepDirs.flatMap((d) => ['-e', d]);
  for (const t of trees) await t.git.run(t.dir, [...FULL_INDEX, 'clean', '-ffdxq', ...keep], sig);
}
