// Đọc nguyên byte các file dưới vài đường dẫn ở một commit (plugin snapshot, F06 R2b, T-06-26): hai lệnh git cho mọi số file.
// Chỉ đọc object: không đọc working tree, không qua bộ lọc / thuộc tính (`git archive`, `checkout-index` chạy smudge filter).
import { createHash } from 'node:crypto';
import { WorkspaceError, assertFullSha, type GitClient } from './git.ts';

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

const ENTRY = /^(\d{6}) (blob|commit) ([0-9a-f]+) +(-|\d+)\t([\s\S]+)$/;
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
    if (!m) throw failed(`git ls-tree: dòng lạ ${line.slice(0, 100)}`);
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
  if (blobs.length === 0) return { files: [], skipped };
  // Mỗi blob kèm một dòng đầu (oid, loại, độ dài) và một `\n`.
  const batch = await git.run(root, ['cat-file', '--batch'], {
    stdin: blobs.map((b) => `${b.oid}\n`).join(''), stdoutEncoding: 'latin1', maxOutputBytes: bytes + blobs.length * 100,
  });
  if (batch.truncated) throw failed('git cat-file: output bị cắt');
  const data = splitBatch(Buffer.from(batch.stdout, 'latin1'), blobs.map((b) => b.oid));
  return { files: blobs.map((b, i) => ({ path: b.path, data: data[i] as Uint8Array })), skipped };
}
