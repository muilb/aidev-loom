// Đọc nguyên byte các file dưới vài đường dẫn ở một commit (plugin snapshot, F06 R2b, T-06-26; `prompt_file` của project, F12
// R2d, T-05-11): hai lệnh git cho mọi số file.
// Chỉ đọc object: không đọc working tree, không qua bộ lọc / thuộc tính (`git archive`, `checkout-index` chạy smudge filter).
import { createHash } from 'node:crypto';
import { WorkspaceError, assertFullSha, type GitClient, listAll } from './git.ts';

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

const ENTRY = /^(\d{6}) (blob|commit|tree) ([0-9a-f]+) +(-|BAD|\d+)\t([\s\S]+)$/;
const failed = (message: string) => new WorkspaceError('git_failed', message);

/** Oid của mục `path` (thư mục, file, symlink…) ở commit `sha`; không có → null. Không đọc được commit → ném, không coi là không có. */
export async function pathOidAt(git: GitClient, root: string, sha: string, path: string): Promise<string | null> {
  assertFullSha(sha);
  const out = await git.out(root, ['ls-tree', '-z', '--full-tree', sha, '--', path]);
  if (out === '') return null;
  const oid = /^\d{6} [a-z]+ ([0-9a-f]+)\t/.exec(out)?.[1];
  if (oid === undefined) throw failed(`git ls-tree: dòng lạ ${out.slice(0, 100)}`);
  return oid;
}

/** Tách output của `cat-file --batch` theo thứ tự đã hỏi; băm lại từng blob để chắc byte không bị biến đổi trên đường đọc. */
function splitBatch(out: Buffer, oids: readonly string[]): Uint8Array[] {
  let at = 0;
  return oids.map((oid) => {
    const eol = out.indexOf(10, at);
    const head = out.toString('latin1', at, Math.max(eol, at));
    const size = Number(/^[0-9a-f]+ blob (\d+)$/.exec(head)?.[1] ?? NaN);
    if (!head.startsWith(oid) || Number.isNaN(size)) throw failed(`git cat-file: không đọc được blob ${oid}`);
    const data = out.subarray(eol + 1, eol + 1 + size);
    at = eol + size + 2;
    const hash = createHash(oid.length === 64 ? 'sha256' : 'sha1').update(`blob ${size}\0`).update(data).digest('hex');
    if (hash !== oid) throw failed(`git cat-file: nội dung blob ${oid} sai hash`);
    return data;
  });
}

/** Byte của các blob theo thứ tự; `bytes` = tổng cỡ đã biết từ tree. */
async function readBlobs(git: GitClient, root: string, oids: readonly string[], bytes: number): Promise<Uint8Array[]> {
  if (oids.length === 0) return [];
  // Mỗi blob kèm một dòng đầu (oid, loại, độ dài) và một `\n`.
  const batch = await git.run(root, ['cat-file', '--batch'], {
    stdin: oids.map((oid) => `${oid}\n`).join(''), stdoutEncoding: 'latin1', maxOutputBytes: bytes + oids.length * 100,
  });
  if (batch.truncated) throw failed('git cat-file: output bị cắt');
  return splitBatch(Buffer.from(batch.stdout, 'latin1'), oids);
}

/** File thường (kể cả có quyền chạy) dưới `paths` ở commit `sha`; đường dẫn không có thì bỏ qua. */
export async function readTreeFiles(git: GitClient, root: string, sha: string, paths: readonly string[], limits: TreeLimits): Promise<TreeFiles> {
  assertFullSha(sha);
  const list = await git.run(root, ['ls-tree', '-r', '-l', '-z', '--full-tree', sha, '--', ...paths]);
  if (list.truncated) throw failed('git ls-tree: danh sách file quá dài');
  const blobs: { path: string; oid: string }[] = [];
  const skipped: TreeSkipped[] = [];
  let bytes = 0;
  for (const line of list.stdout.split('\0')) {
    if (line === '') continue;
    const m = ENTRY.exec(line);
    if (!m || m[4] === 'BAD') throw failed(`git ls-tree: dòng lạ ${line.slice(0, 100)}`);
    const [, mode = '', type, oid = '', size, path = ''] = m;
    if (type === 'commit') skipped.push({ path, kind: 'submodule' });
    else if (!mode.startsWith('100')) skipped.push({ path, kind: 'symlink' });
    else if (limits.only && !limits.only(path)) continue;
    else if (Number(size) > (limits.maxFileBytes ?? Infinity)) skipped.push({ path, kind: 'too_large' });
    else {
      blobs.push({ path, oid });
      bytes += Number(size);
    }
  }
  if (blobs.length > limits.maxFiles || !(bytes <= limits.maxBytes)) return { tooLarge: { files: blobs.length, bytes } };
  const data = await readBlobs(git, root, blobs.map((b) => b.oid), bytes);
  return { files: blobs.map((b, i) => ({ path: b.path, data: data[i] as Uint8Array })), skipped };
}

/** Mọi đường dẫn ở commit `sha` (sha đầy đủ), từ gốc repo, dấu `/`; submodule có `/` ở cuối. Luôn đủ, không thì ném. */
export async function listPathsAt(git: GitClient, root: string, sha: string): Promise<string[]> {
  assertFullSha(sha);
  const { stdout } = await listAll(git, root, ['ls-tree', '-r', '-z', '--full-tree', sha], {});
  return stdout.split('\0').flatMap((line) => {
    if (line === '') return [];
    const m = /^(\d{6}) [a-z]+ [0-9a-f]+\t([\s\S]+)$/.exec(line);
    if (!m) throw failed(`git ls-tree: dòng lạ ${line.slice(0, 100)}`);
    return [m[1] === '160000' ? `${m[2]}/` : (m[2] as string)];
  });
}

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

/** Một đường dẫn ở commit. `data` null = file lớn hơn `maxBytes`, không đọc. `missing_blob`: có trong tree mà không có object. */
export type PathRead = { bytes: number; data: Uint8Array | null } | { problem: 'missing' | 'not_regular_file' | 'missing_blob' };

/**
 * Đọc từng đường dẫn của `paths` (từ gốc repo, dấu `/`, khớp nguyên văn) ở commit `sha`; mỗi đường dẫn có đúng một kết quả.
 * Thư mục, symlink, submodule → `not_regular_file`; symlink không được theo, kể cả khi là thư mục ở giữa đường dẫn (`missing`).
 */
export async function readPathsAt(git: GitClient, root: string, sha: string, paths: readonly string[], maxBytes: number): Promise<Map<string, PathRead>> {
  assertFullSha(sha);
  const out = new Map<string, PathRead>(paths.map((p) => [p, { problem: 'missing' }]));
  if (out.size === 0) return out;
  const list = await git.run(root, ['ls-tree', '-l', '-z', '--full-tree', sha, '--', ...out.keys()]);
  if (list.truncated) throw failed('git ls-tree: danh sách file quá dài');
  const blobs: { path: string; oid: string; bytes: number }[] = [];
  for (const line of list.stdout.split('\0')) {
    if (line === '') continue;
    const m = ENTRY.exec(line);
    if (!m) throw failed(`git ls-tree: dòng lạ ${line.slice(0, 100)}`);
    const [, mode = '', type, oid = '', size, path = ''] = m;
    if (!out.has(path)) continue;
    const bytes = Number(size);
    if (type !== 'blob' || !mode.startsWith('100')) out.set(path, { problem: 'not_regular_file' });
    else if (Number.isNaN(bytes)) out.set(path, { problem: 'missing_blob' });
    else if (bytes > maxBytes) out.set(path, { bytes, data: null });
    else blobs.push({ path, oid, bytes });
  }
  const data = await readBlobs(git, root, blobs.map((b) => b.oid), blobs.reduce((n, b) => n + b.bytes, 0));
  blobs.forEach((b, i) => out.set(b.path, { bytes: b.bytes, data: data[i] as Uint8Array }));
  return out;
}
