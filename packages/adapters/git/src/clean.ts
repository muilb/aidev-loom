// T-08-04: cây sạch cho check (02 §6.4, F08 R1) — `clean -ffdx` trong worktree và mọi submodule đã khởi tạo,
// giữ `cache_dirs`; file đã track bị sửa → `dirty_tree`. Không qua shell (không `submodule foreach`).
import fs from 'node:fs';
import path from 'node:path';
import type { AbortSignalLike, ProcessResult } from '@aidev/contracts';
import { diffWithAttributes } from './attributes.ts';
import { WorkspaceError, listAll, pinGit, type GitClient } from './git.ts';
import { entryAt, gitlinkState } from './gitlink-dir.ts';
import { FULL_INDEX, diffFromHead, proveTree, rawTree } from './head-diff.ts';
import { gitfileTarget, realDir } from './module-dirs.ts';
import {
  LIST_INDEX, MAX_SUBMODULE_DEPTH, backlinkOk, commonDirOk, isInside, linkCheck, openSubmodule, readLinks, submoduleLinks, type LinkCheck,
} from './submodule-links.ts';
import { commitTree, decodeUtf8, sameStage } from './tree-hash.ts';

/**
 * Đường dẫn (tương đối, `/`) của submodule đã khởi tạo trong `dir`: gitlink trong index hoặc trong cây của HEAD, và có
 * `.git`. Lấy cả HEAD vì agent gỡ được gitlink khỏi index (`update-index --force-remove`, `rm --cached`) để bước kiểm bỏ
 * sót, rồi `add -A` thêm lại (review Duet #225). Không đọc `.gitmodules` (agent sửa được, và gitlink mới vẫn bị kiểm lại
 * sau `add -A`, xem `assertCommitSafe`).
 */
export async function initializedSubmodules(git: GitClient, dir: string, signal?: AbortSignalLike): Promise<string[]> {
  return [...(await readLinks(git, dir, signal)).keys()].filter((rel) => fs.existsSync(path.join(dir, rel, '.git')));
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

/** Việc bị từ chối: làm sạch cây (`cleanTree`) hay `add -A` + commit (`assertCommitSafe`). */
type Action = 'clean' | 'commit';

const refuse = (dir: string, why: string, action: Action = 'clean'): WorkspaceError =>
  new WorkspaceError(
    'dirty_tree',
    `${action === 'clean' ? 'Không làm sạch' : 'Không commit'} '${dir}': ${why}. Cây này có thể trỏ ra ngoài worktree hoặc mang cấu hình git lạ.`,
  );

/** Git nhận đúng `dirReal` làm gốc cây (chặn `core.worktree` trỏ đi nơi khác). */
async function assertTopLevel(git: GitClient, dir: string, dirReal: string, action: Action, signal?: AbortSignalLike): Promise<void> {
  const top = realDir(await git.out(dir, ['rev-parse', '--show-toplevel'], { signal }));
  if (top === null || path.relative(top, dirReal) !== '') throw refuse(dir, 'git nhận gốc cây khác (core.worktree trỏ ra ngoài)', action);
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
  /** Chỉ khi làm sạch (`readHead`). */
  raw?: RawLists;
  /** Đọc lúc tìm submodule, chỉ khi làm sạch (`readClean`). */
  lists?: { head: string; stage: string; index: string };
}

/** Kết quả đọc của một cây, chưa kiểm; `treeOid` là oid cây ghi trong commit HEAD, đã kiểm mã băm (`realHead`). */
interface RawLists {
  treeOid?: string | undefined;
  tree: PromiseSettledResult<ProcessResult>;
  index: PromiseSettledResult<ProcessResult>;
  /** `ls-files -v` (`hiddenByIndexFlags`). */
  flags: PromiseSettledResult<ProcessResult>;
}

const settled = <T>(r: PromiseSettledResult<T>): T => {
  if (r.status === 'rejected') throw r.reason;
  return r.value;
};

/**
 * HEAD của cây (`realHead`). Khi làm sạch thì đọc luôn cây của HEAD và index vào `t.raw`: các lệnh này chỉ đọc và không cần kết quả
 * của nhau nên chạy cùng lúc (T-08-22). Kết quả và lỗi vẫn được xét sau, theo đúng thứ tự các bước của `cleanTree`. Luôn chờ mọi
 * lệnh xong rồi mới trả hay ném lỗi: không để process git nào còn chạy trên cây.
 */
async function readHead(t: TrustedTree, action: Action, signal?: AbortSignalLike): Promise<{ sha: string } | null> {
  if (action === 'commit') return realHead(t.git, t.dir, action, signal);
  const [head, tree, index, flags] = await Promise.allSettled([
    realHead(t.git, t.dir, action, signal),
    rawTree(t.git, t.dir, signal),
    listAll(t.git, t.dir, [...FULL_INDEX, ...LIST_INDEX], { signal, stdoutEncoding: 'latin1' }),
    listAll(t.git, t.dir, ['ls-files', '-v', '-z'], { signal }),
  ]);
  const real = settled(head);
  t.raw = { treeOid: real?.tree, tree, index, flags };
  return real;
}

/**
 * Danh sách file của HEAD đã chứng minh bằng mã băm (`head`, và `stage` dạng `ls-files --stage`), và index thật (`index`,
 * chưa so với HEAD). `stage` và `index` là latin1 để so đúng từng byte đường dẫn.
 */
async function readClean(t: TrustedTree, signal?: AbortSignalLike): Promise<NonNullable<TrustedTree['lists']>> {
  const { raw } = t;
  const proven = raw?.treeOid === undefined ? null : await proveTree(t.git, t.dir, settled(raw.tree), raw.treeOid, signal);
  if (raw === undefined || proven === null) throw refuse(t.dir, 'nội dung cây của HEAD trong kho object không đọc được hoặc không khớp mã băm');
  return { head: decodeUtf8(proven.files), stage: proven.stage, index: settled(raw.index).stdout };
}

/** Gitlink của một cây (`submoduleLinks`); làm sạch thì lấy từ danh sách đã chứng minh và giữ các danh sách đó trong `t`. */
async function treeLinks(t: TrustedTree, action: Action, signal?: AbortSignalLike): Promise<Map<string, string | null>> {
  if (action === 'clean') {
    t.lists = await readClean(t, signal);
    return submoduleLinks(decodeUtf8(t.lists.index), t.lists.head);
  }
  return readLinks(t.git, t.dir, signal);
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
    if ((await readHead(root, action, signal)) === null) throw refuse(worktree, 'HEAD của worktree không trỏ tới commit nào', action);
  }
  return [root, ...(await submoduleTrees(git, root, pinned, linkCheck(rootReal, pinned), action, signal))];
}

/**
 * Mọi submodule đã khởi tạo dưới `root` (đệ quy, tới `MAX_SUBMODULE_DEPTH`): thư mục thật trong worktree; file `.git`
 * trỏ tới gitdir đã liệt kê trong `modules/` của gitdir cha, không dùng chung, không có `commondir` (`openSubmodule`); git
 * nhận đúng thư mục làm gốc cây; HEAD trỏ tới commit có thật, và khi làm sạch thì đúng commit mà HEAD của cây cha ghim
 * (check phải chạy trên thứ PR ghim). Thư mục `.git` agent tự tạo (có thể đặt `core.fsmonitor`, `filter.*`… chạy chương
 * trình) hay file `.git` trỏ sang checkout khác đều bị từ chối.
 */
async function submoduleTrees(
  git: GitClient,
  root: TrustedTree,
  rootGitDir: string,
  check: LinkCheck,
  action: Action,
  signal?: AbortSignalLike,
): Promise<TrustedTree[]> {
  const trees: TrustedTree[] = [];
  const collect = async (tree: TrustedTree, gitDirOf: string, depth: number): Promise<void> => {
    const links = await treeLinks(tree, action, signal);
    if (depth >= MAX_SUBMODULE_DEPTH) {
      const open = [...links.keys()].some((rel) => !['empty', 'unknown'].includes(gitlinkState(tree.dir, rel)));
      if (open || (action === 'clean' && links.size > 0)) throw refuse(tree.dir, `submodule lồng quá ${MAX_SUBMODULE_DEPTH} cấp`, action);
      return;
    }
    for (const [rel, pinnedSha] of links) {
      const sub = path.join(tree.dir, rel);
      const state = gitlinkState(tree.dir, rel);
      if (state !== 'initialized') {
        if (action === 'commit' && state === 'unchecked') throw refuse(sub, 'không kiểm được thư mục của submodule', action);
        if (action === 'clean' && state !== 'empty') throw refuse(sub, 'submodule không có .git (hoặc không đọc được) mà thư mục không rỗng; xoá thư mục đó hoặc chạy `git submodule update --init`', action);
        continue;
      }
      const opened = openSubmodule(check, sub, gitDirOf);
      if ('why' in opened) throw refuse(sub, opened.why, action);
      // `git status` / `add -A` của gốc vào submodule theo file `.git` + `core.worktree` của nó: kiểm git nhận đúng thư mục.
      await assertTopLevel(git, sub, opened.real, action, signal);
      const subTree: TrustedTree = { dir: sub, git: pinGit(git, sub, opened.gitDir) };
      const head = await readHead(subTree, action, signal);
      if (head === null) throw refuse(sub, 'HEAD của submodule không trỏ tới commit nào', action);
      if (action === 'clean' && head.sha !== pinnedSha) throw refuse(sub, 'submodule không ở commit mà repo cha ghim', action);
      trees.push(subTree);
      await collect(subTree, opened.gitDir, depth + 1);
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
  await submoduleTrees(git, { dir: worktree, git }, rootGitDir, linkCheck(rootReal, rootGitDir), 'commit', signal);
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
function hiddenByIndexFlags(t: TrustedTree): string[] {
  if (t.raw === undefined) throw refuse(t.dir, 'chưa đọc cờ của index');
  const { stdout: out } = settled(t.raw.flags);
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
    const hidden = hiddenByIndexFlags(t);
    if (hidden.length > 0) throw refuse(t.dir, `file đã track mang cờ assume-unchanged / skip-worktree mà vẫn có trên đĩa: ${hidden.slice(0, 20).join(', ')}`);
  }
  // Chỉ ghi vào thư mục worktree (không đụng phần dùng chung) → không cần khoá repo.
  // Từng cây, không chỉ gốc: config `submodule.<tên>.ignore` làm `status` ở cây cha không báo thay đổi bên trong.
  for (const t of trees) {
    const status = t.git.out(t.dir, [...FULL_INDEX, 'status', '--porcelain=v1', '--untracked-files=no', '--ignore-submodules=untracked'], sig);
    // So danh sách trong lúc chờ `status`; hai phép kiểm đều phải đạt, `status` xét trước.
    const sameIndex = t.lists !== undefined && sameStage(t.lists.index, t.lists.stage);
    const dirty = await status;
    if (dirty !== '') throw new WorkspaceError('dirty_tree', `File đã track bị sửa, chưa commit${t === root ? '' : ` (${t.dir})`}:\n${dirty.slice(0, 2000)}`);
    if (!sameIndex) throw refuse(t.dir, 'index của git không khớp danh sách file của HEAD');
  }
  for (const t of trees) {
    const compare = (): Promise<string[]> => differsFromHead(t, t === root ? req.sparse : undefined, req.signal);
    const diff = await diffWithAttributes(t.git, t.dir, t.lists?.stage ?? '', compare, req.signal);
    if (diff.length > 0) throw new WorkspaceError('dirty_tree', `Cây khác HEAD (so trên index tạm), chưa commit: ${t.dir}\n${diff.join('\n').slice(0, 2000)}`);
  }
  const keep = req.keepDirs.flatMap((d) => ['-e', d]);
  for (const t of trees) await t.git.run(t.dir, [...FULL_INDEX, 'clean', '-ffdxq', ...keep], sig);
}
