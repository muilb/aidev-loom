// Đọc nguyên byte các file dưới vài đường dẫn ở một commit (plugin snapshot, F06 R2b, T-06-26; `prompt_file` của project, F12
// R2d, T-05-11; kho memory, T-15-03). Chỉ đọc object đã kiểm mã băm từ commit (`proven-objects.ts`): không đọc working tree,
// không qua bộ lọc / thuộc tính (`git archive`, `checkout-index` chạy smudge filter).
import { posix } from 'node:path';
import { WorkspaceError, assertFullSha, type GitClient } from './git.ts';
import {
  MAX_DEPTH, MAX_ENTRIES, RepoObjectError, TREE_MODE, blobSizes, entryAt, filesUnder, isRegular, provenCommit, proveSizes, readBlobs, treeEntries, type FileEntry,
} from './proven-objects.ts';
import { decodeUtf8, type Entry } from './tree-hash.ts';

export interface TreeFile {
  /** Đường dẫn từ gốc repo, dấu `/`; đúng như trong tree, chưa kiểm an toàn để ghi ra đĩa. */
  path: string;
  data: Uint8Array;
}

export interface TreeLimits {
  maxFiles: number;
  maxBytes: number;
  /** File lớn hơn thì không đọc, báo trong `skipped`, không tính vào hai trần trên. */
  maxFileBytes?: number;
  /** Chỉ đọc file thường có đường dẫn khớp; file khác bỏ qua không báo, không tính vào trần. */
  only?: (path: string) => boolean;
}

export interface TreeSkipped {
  path: string;
  kind: 'symlink' | 'submodule' | 'too_large';
}

/** `skipped`: symlink (không theo), submodule (không đọc), file quá `maxFileBytes`. Vượt trần → không đọc file nào, chỉ báo số đo. */
export type TreeFiles =
  | { files: TreeFile[]; skipped: TreeSkipped[] }
  | { tooLarge: { files: number; bytes: number } };

type Sized = FileEntry & { bytes: number };

const total = (blobs: readonly Sized[]): number => blobs.reduce((n, b) => n + b.bytes, 0);

/** Oid của mục `path` (thư mục, file, symlink…) ở commit `sha`; không có → null. Không đọc được commit → ném, không coi là không có. */
export async function pathOidAt(git: GitClient, root: string, sha: string, path: string): Promise<string | null> {
  return (await entryAt(git, root, sha, path))?.oid ?? null;
}

/** Thứ tự của git: thư mục so như có `/` ở cuối. */
const gitOrder = (a: FileEntry, b: FileEntry): number => {
  const key = (e: FileEntry): Buffer => Buffer.from(e.mode === TREE_MODE ? `${e.path}/` : e.path);
  return Buffer.compare(key(a), key(b));
};

async function sized(git: GitClient, root: string, files: readonly FileEntry[]): Promise<Sized[]> {
  const sizes = await blobSizes(git, root, files.map((f) => f.oid));
  return files.map((f, i) => ({ ...f, bytes: sizes[i] ?? 0 }));
}

/** File thường (kể cả có quyền chạy) dưới `paths` ở commit `sha`; đường dẫn không có thì bỏ qua. */
export async function readTreeFiles(git: GitClient, root: string, sha: string, paths: readonly string[], limits: TreeLimits): Promise<TreeFiles> {
  assertFullSha(sha);
  const tops: FileEntry[] = [];
  for (const path of new Set(paths)) {
    const e = await entryAt(git, root, sha, path);
    if (e) tops.push({ path, mode: e.mode, oid: e.oid });
  }
  const wanted: FileEntry[] = [];
  const kinds = new Map<string, TreeSkipped['kind']>();
  const all: FileEntry[] = [];
  for (const top of tops.sort(gitOrder)) {
    // Không `push(...files)`: danh sách dài quá số đối số của một lời gọi hàm.
    for (const f of await filesUnder(git, root, top)) all.push(f);
  }
  for (const f of all) {
    if (f.mode === '160000') kinds.set(f.path, 'submodule');
    else if (!isRegular(f)) kinds.set(f.path, 'symlink');
    else if (!limits.only || limits.only(f.path)) wanted.push(f);
  }
  const files = await sized(git, root, wanted);
  const big = files.filter((f) => f.bytes > (limits.maxFileBytes ?? Infinity));
  const blobs = files.filter((f) => f.bytes <= (limits.maxFileBytes ?? Infinity));
  await proveSizes(git, root, big);
  const bytes = total(blobs);
  if (blobs.length > limits.maxFiles) return { tooLarge: { files: blobs.length, bytes } };
  if (bytes > limits.maxBytes) {
    await proveSizes(git, root, blobs);
    return { tooLarge: { files: blobs.length, bytes } };
  }
  for (const f of big) kinds.set(f.path, 'too_large');
  const data = await readBlobs(git, root, blobs.map((b) => b.oid), bytes);
  return {
    files: blobs.map((b, i) => ({ path: b.path, data: Buffer.from(data[i] ?? '', 'latin1') })),
    skipped: all.flatMap((f) => {
      const kind = kinds.get(f.path);
      return kind === undefined ? [] : [{ path: f.path, kind }];
    }),
  };
}

/**
 * Mọi đường dẫn không phải thư mục ở commit `sha` (file, symlink; submodule có `/` ở cuối), thứ tự như `git ls-tree -r`. Đọc từ
 * object đã kiểm mã băm từ commit (lint memory, T-15-13); thiếu hay hỏng object → `RepoObjectError`, không trả danh sách thiếu.
 */
export async function listPathsAt(git: GitClient, root: string, sha: string): Promise<string[]> {
  const { tree } = await provenCommit(git, root, sha);
  return (await filesUnder(git, root, { path: '', mode: TREE_MODE, oid: tree })).map((f) => {
    const path = f.path.slice(1);
    return f.mode === '160000' ? `${path}/` : path;
  });
}

/** Tên các file thường ngay ở gốc repo tại commit `sha` (F08 R13), thứ tự như git; bỏ thư mục, symlink, submodule. Chỉ đọc cây gốc, nên repo lớn vẫn nhanh. */
export async function rootFilesAt(git: GitClient, root: string, sha: string): Promise<string[]> {
  assertFullSha(sha);
  const { tree } = await provenCommit(git, root, sha);
  const [entries = []] = await treeEntries(git, root, [tree]);
  return entries.filter(isRegular).map((e) => decodeUtf8(e.name));
}

/** Một đường dẫn khác nhau giữa hai commit; mode 6 chữ số, `000000` = không có, `120000` = symlink, `160000` = submodule. */
export interface TreeChange {
  status: 'A' | 'M' | 'D' | 'T';
  path: string;
  oldMode: string;
  newMode: string;
}

type Side = Entry | undefined;
type Pair = readonly [string | null, string | null];

const failed = (message: string) => new WorkspaceError('git_failed', `so hai cây: ${message}`);
const subtree = (e: Side): string | null => (e?.mode === TREE_MODE ? e.oid : null);

/** Ghép mục của hai tree theo thứ tự của git (thư mục so như có `/` ở cuối): file `x` và thư mục `x` là hai mục khác nhau. */
function paired(a: readonly Entry[], b: readonly Entry[]): [Side, Side][] {
  const key = (e: Entry): string => (e.mode === TREE_MODE ? `${e.name}/` : e.name);
  const all = new Map<string, [Side, Side]>();
  for (const e of a) all.set(key(e), [e, undefined]);
  for (const e of b) all.set(key(e), [all.get(key(e))?.[0], e]);
  // Tên là byte (latin1) nên so từng ký tự là so từng byte.
  return [...all].sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)).map(([, v]) => v);
}

/** Đọc trước (đã kiểm mã băm) mọi thư mục khác nhau giữa hai cây, mỗi tầng một lần gọi git. */
async function loadDiffering(git: GitClient, root: string, from: string, to: string): Promise<(oid: string | null) => readonly Entry[]> {
  const trees = new Map<string, readonly Entry[]>();
  const entries = (oid: string | null): readonly Entry[] => {
    const got = oid === null ? [] : trees.get(oid);
    if (got === undefined) throw failed(`chưa đọc tree ${oid ?? ''}`);
    return got;
  };
  let seen = 0;
  for (let level: Pair[] = from === to ? [] : [[from, to]], depth = 0; level.length > 0; depth++) {
    seen += level.length;
    if (depth > MAX_DEPTH || seen > MAX_ENTRIES) throw failed('cây quá sâu hay quá nhiều thư mục khác nhau');
    const need = [...new Set(level.flat().filter((o): o is string => o !== null && !trees.has(o)))];
    (await treeEntries(git, root, need)).forEach((e, i) => trees.set(need[i] as string, e));
    const next = new Map<string, Pair>();
    for (const [x, y] of level) {
      for (const [p, q] of paired(entries(x), entries(y))) {
        const pair = [subtree(p), subtree(q)] as const;
        if (pair[0] !== pair[1]) next.set(pair.join(' '), pair);
      }
    }
    level = [...next.values()];
  }
  return entries;
}

/**
 * Mọi đường dẫn (file, symlink, submodule) khác nhau giữa cây của hai commit, sha đầy đủ, thứ tự và ý nghĩa như
 * `git diff-tree -r --no-renames`: đổi tên là một `D` và một `A`; đổi mode là `M`, đổi loại là `T`. Đọc từ object đã kiểm mã băm
 * (`proven-objects.ts`), không theo replace object hay `.gitmodules`; chỉ so tree, không cần blob. Thiếu hay hỏng object → ném.
 */
export async function treeChanges(git: GitClient, root: string, from: string, to: string): Promise<TreeChange[]> {
  const a = (await provenCommit(git, root, from)).tree;
  const b = (await provenCommit(git, root, to)).tree;
  const entries = await loadDiffering(git, root, a, b);
  const out: TreeChange[] = [];
  let seen = 0;
  const walk = (dir: string, x: string | null, y: string | null): void => {
    for (const [p, q] of paired(entries(x), entries(y))) {
      if (++seen > MAX_ENTRIES) throw failed('quá nhiều đường dẫn khác nhau');
      const path = `${dir}${decodeUtf8((p ?? q)?.name ?? '')}`;
      if (subtree(p) !== null || subtree(q) !== null) {
        if (p?.oid !== q?.oid) walk(`${path}/`, subtree(p), subtree(q));
      } else if (p?.mode !== q?.mode || p?.oid !== q?.oid) {
        const status = !p ? 'A' : !q ? 'D' : p.mode.slice(0, 3) === q.mode.slice(0, 3) ? 'M' : 'T';
        out.push({ status, path, oldMode: p?.mode ?? '000000', newMode: q?.mode ?? '000000' });
      }
    }
  };
  if (a !== b) walk('', a, b);
  return out;
}

/**
 * Một đường dẫn ở commit. `data` null = file lớn hơn `maxBytes`, không đọc. `missing_blob`: có trong tree mà nội dung thiếu hay
 * hỏng (`error`).
 */
export type PathRead = { bytes: number; data: Uint8Array | null } | { problem: 'missing' | 'not_regular_file' } | { problem: 'missing_blob'; error: RepoObjectError };

/**
 * Đọc từng đường dẫn của `paths` (từ gốc repo, dấu `/`, khớp nguyên văn) ở commit `sha`; mỗi đường dẫn có đúng một kết quả.
 * Thư mục, symlink, submodule → `not_regular_file`; symlink không được theo, kể cả khi là thư mục ở giữa đường dẫn (`missing`).
 * Commit hay thư mục không đọc được → ném.
 */
export async function readPathsAt(git: GitClient, root: string, sha: string, paths: readonly string[], maxBytes: number): Promise<Map<string, PathRead>> {
  assertFullSha(sha);
  const out = new Map<string, PathRead>(paths.map((p) => [p, { problem: 'missing' }]));
  const found: FileEntry[] = [];
  for (const path of out.keys()) {
    const e = await entryAt(git, root, sha, path);
    if (e && isRegular(e)) found.push({ path, mode: e.mode, oid: e.oid });
    else if (e) out.set(path, { problem: 'not_regular_file' });
  }
  const read = async (files: readonly FileEntry[]): Promise<void> => {
    const all = await sized(git, root, files);
    const big = all.filter((f) => f.bytes > maxBytes);
    const blobs = all.filter((f) => f.bytes <= maxBytes);
    await proveSizes(git, root, big);
    const data = await readBlobs(git, root, blobs.map((b) => b.oid), total(blobs));
    for (const { path, bytes } of big) out.set(path, { bytes, data: null });
    blobs.forEach((b, i) => out.set(b.path, { bytes: b.bytes, data: Buffer.from(data[i] ?? '', 'latin1') }));
  };
  try {
    await read(found);
  } catch (err) {
    if (!(err instanceof RepoObjectError)) throw err;
    // Một file hỏng không làm hỏng kết quả của các file kia: đọc lại từng file.
    for (const f of found) {
      await read([f]).catch((error: unknown) => {
        if (!(error instanceof RepoObjectError)) throw error;
        out.set(f.path, { problem: 'missing_blob', error });
      });
    }
  }
  return out;
}

const LINK_MODE = '120000';
/** Đích của symlink dài hơn thì coi như không theo được (trần đường dẫn của Linux). */
const MAX_LINK_BYTES = 4096;

/**
 * File thường mà symlink `path` trỏ tới, trong cùng repo và cùng commit `sha`; `path` trả về là đường dẫn của đích. Chỉ theo một
 * bước. Không phải symlink, đích ra ngoài repo (tuyệt đối, `..` quá gốc), không có, là symlink khác hay thư mục, hoặc lớn hơn
 * `maxBytes` → null.
 */
export async function readLinkedFileAt(git: GitClient, root: string, sha: string, path: string, maxBytes: number): Promise<TreeFile | null> {
  assertFullSha(sha);
  const link = await entryAt(git, root, sha, path);
  if (link?.mode !== LINK_MODE) return null;
  const [bytes = 0] = await blobSizes(git, root, [link.oid]);
  if (bytes > MAX_LINK_BYTES) return null;
  const [text = ''] = await readBlobs(git, root, [link.oid], bytes);
  const to = decodeUtf8(text);
  // `\` và `:` là đường dẫn tuyệt đối hay dấu phân cách trên Windows.
  if (to === '' || to.startsWith('/') || /[\\:\0]/.test(to)) return null;
  const target = posix.join(posix.dirname(path), to);
  if (target === '..' || target.startsWith('../')) return null;
  const read = (await readPathsAt(git, root, sha, [target], maxBytes)).get(target);
  if (read && 'problem' in read && read.problem === 'missing_blob') throw read.error;
  return read && 'data' in read && read.data !== null ? { path: target, data: read.data } : null;
}
