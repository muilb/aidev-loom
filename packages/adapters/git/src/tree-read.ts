// Đọc nguyên byte các file dưới vài đường dẫn ở một commit (plugin snapshot, F06 R2b, T-06-26; `prompt_file` của project, F12
// R2d, T-05-11; kho memory, T-15-03). Chỉ đọc object đã kiểm mã băm từ commit (`proven-objects.ts`): không đọc working tree,
// không qua bộ lọc / thuộc tính (`git archive`, `checkout-index` chạy smudge filter).
import { WorkspaceError, assertFullSha, type GitClient, listAll } from './git.ts';
import { RepoObjectError, TREE_MODE, blobSizes, entryAt, filesUnder, provenCommit, proveSizes, readBlobs, type FileEntry } from './proven-objects.ts';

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

const isRegular = (e: { mode: string }): boolean => e.mode.startsWith('100');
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

const failed = (message: string) => new WorkspaceError('git_failed', message);

/** Một đường dẫn khác nhau giữa hai commit; mode 6 chữ số, `000000` = không có, `120000` = symlink, `160000` = submodule. */
export interface TreeChange {
  status: 'A' | 'M' | 'D' | 'T';
  path: string;
  oldMode: string;
  newMode: string;
}

/**
 * Mọi đường dẫn (file, symlink, submodule) khác nhau giữa cây của hai commit, sha đầy đủ. Chỉ so tree, không cần blob; đổi tên là
 * một `D` và một `A`; đổi mode là `M`, đổi loại là `T`. Luôn đủ, thiếu object hay đọc không hết thì ném.
 */
export async function treeChanges(git: GitClient, root: string, from: string, to: string): Promise<TreeChange[]> {
  assertFullSha(from);
  assertFullSha(to);
  const { stdout } = await listAll(git, root, ['diff-tree', '-r', '-z', '--raw', '--no-renames', '--ignore-submodules=none', from, to, '--'], {});
  const parts = stdout.split('\0');
  if (parts.pop() !== '' || parts.length % 2 !== 0) throw failed('git diff-tree: output dở dang');
  const out: TreeChange[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    const m = /^:(\d{6}) (\d{6}) [0-9a-f]+ [0-9a-f]+ ([AMDT])$/.exec(parts[i] as string);
    if (!m) throw failed(`git diff-tree: dòng lạ ${(parts[i] as string).slice(0, 100)}`);
    out.push({ status: m[3] as TreeChange['status'], path: parts[i + 1] as string, oldMode: m[1] as string, newMode: m[2] as string });
  }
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
