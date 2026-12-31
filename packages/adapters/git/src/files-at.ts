// File chữ khớp điều kiện ở một commit, đọc từng phần theo chỗ còn lại (F07 R1b, T-07-06). Chỉ đọc object đã kiểm mã băm từ commit:
// file chưa commit hay vừa sửa trong thư mục làm việc không lọt vào.
import type { DiffReadOptions } from './diff.ts';
import type { GitClient } from './git.ts';
import { stopIfAborted } from './proven-diff.ts';
import { TREE_MODE, blobSizes, filesUnder, provenCommit, proveSizes, readBlobs } from './proven-objects.ts';

export interface SizedFile {
  /** Từ gốc repo, dấu `/`. */
  path: string;
  oid: string;
  bytes: number;
}

/** File thường mà `want` nhận, thứ tự như git, kèm cỡ. Symlink và submodule không tính: nội dung nằm ngoài commit này. */
export async function filesAt(git: GitClient, root: string, sha: string, want: (path: string) => boolean, o: DiffReadOptions = {}): Promise<SizedFile[]> {
  const { tree } = await provenCommit(git, root, sha);
  const all = await filesUnder(git, root, { path: '', mode: TREE_MODE, oid: tree });
  const files = all.filter((f) => f.mode.startsWith('100')).map((f) => ({ path: f.path.slice(1), oid: f.oid })).filter((f) => want(f.path));
  stopIfAborted(o.signal);
  const sizes = await blobSizes(git, root, files.map((f) => f.oid));
  const out = files.map((f, i) => ({ ...f, bytes: sizes[i] ?? 0 }));
  await proveSizes(git, root, out);
  return out;
}

const utf8 = new TextDecoder('utf-8', { fatal: true });

/** Nội dung các file của `filesAt`, cùng thứ tự; `null` = không phải chữ UTF-8 (hoặc có byte NUL). */
export async function readTextsAt(git: GitClient, root: string, files: readonly SizedFile[], o: DiffReadOptions = {}): Promise<(string | null)[]> {
  stopIfAborted(o.signal);
  if (files.length === 0) return [];
  const data = await readBlobs(git, root, files.map((f) => f.oid), files.reduce((n, f) => n + f.bytes, 0));
  return data.map((body) => {
    if (body.includes('\0')) return null;
    try {
      return utf8.decode(Buffer.from(body, 'latin1'));
    } catch {
      return null;
    }
  });
}
