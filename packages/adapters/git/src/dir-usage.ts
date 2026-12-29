// Đo dung lượng một cây thư mục (một bản dùng chung): worktree lúc tạo (F10 R1d), lúc dọn (F10 R9) và tab Repo lớn
// (F12 R3d, T-12-32: worktree của project, cache dùng chung). Không theo symlink / junction, kể cả khi gốc là liên kết.
import type { Dirent, Stats } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AbortSignalLike } from '@aidev/contracts';

export interface DirUsageOptions {
  /** Trần số mục (file + thư mục con) đã duyệt; vượt → dừng, `complete: false`. */
  maxEntries?: number;
  /** Mốc dừng theo `clock()` (ms); quá mốc → dừng, `complete: false`. */
  deadline?: number;
  clock?: () => number;
  /** Huỷ → dừng, `complete: false`. */
  signal?: AbortSignalLike;
  /**
   * true = lỗi đọc (thư mục / file) và gốc không phải thư mục (vd. file) ném ra như `dirSize` cũ; false = bỏ mục đó,
   * `complete: false`. Gốc là symlink / junction thì cả hai chế độ đều không đi theo: mọi số 0, `complete: false`.
   */
  strict?: boolean;
}

export interface DirUsage {
  bytes: number;
  files: number;
  /** Số mục đã duyệt (file + thư mục con), để trừ vào trần chung của nhiều cây. */
  entries: number;
  /** false = dừng ở trần / bị huỷ / có mục không đọc được / gốc là liên kết: `bytes` là số tối thiểu. */
  complete: boolean;
  /** Gốc có phải thư mục thật không (thiếu → false, `complete: true`, mọi số 0). */
  exists: boolean;
}

/** `lstat` của mỗi chừng này file chạy cùng lúc (nhanh hơn tuần tự với cây lớn, vẫn trả lượt cho event loop). */
const LSTAT_BATCH = 64;

const missing = (err: unknown): boolean => (err as { code?: unknown } | null)?.code === 'ENOENT';

/**
 * Tổng byte các file thường dưới `dir`. Symlink / junction (cả gốc) không bị đi theo. Trần số mục, mốc thời gian và
 * `signal` được kiểm sau mỗi thư mục và mỗi lô `lstat`.
 */
export async function dirUsage(dir: string, opts: DirUsageOptions = {}): Promise<DirUsage> {
  const { maxEntries = Infinity, deadline = Infinity, clock = Date.now, signal, strict = false } = opts;
  const out: DirUsage = { bytes: 0, files: 0, entries: 0, complete: true, exists: false };
  let root: Stats;
  try {
    root = await fs.lstat(dir);
  } catch (err) {
    if (strict) throw err;
    return missing(err) ? out : { ...out, complete: false };
  }
  // Liên kết (symlink, junction): không đi theo, không ném, kể cả `strict`, để không đo nhầm cây ngoài.
  if (root.isSymbolicLink()) return { ...out, complete: false };
  if (!root.isDirectory()) {
    if (strict) throw Object.assign(new Error(`Không phải thư mục: ${dir}`), { code: 'ENOTDIR' });
    return { ...out, complete: false };
  }
  out.exists = true;
  // Mục biến mất giữa lúc đọc (worktree đang chạy) thì bỏ qua; lỗi khác → số tối thiểu.
  const fail = (err: unknown): void => {
    if (strict) throw err;
    if (!missing(err)) out.complete = false;
  };
  const stop = (): boolean => signal?.aborted === true || out.entries >= maxEntries || clock() >= deadline;
  const stack = [dir];
  while (stack.length > 0) {
    if (stop()) return { ...out, complete: false };
    const cur = stack.pop() as string;
    let list: Dirent[];
    try {
      list = await fs.readdir(cur, { withFileTypes: true });
    } catch (err) {
      fail(err);
      continue;
    }
    const files: string[] = [];
    let capped = false;
    for (const e of list) {
      if (out.entries >= maxEntries) {
        capped = true; // vẫn cộng các file đã đếm của thư mục này
        break;
      }
      out.entries += 1;
      if (e.isDirectory()) stack.push(path.join(cur, e.name));
      else if (e.isFile()) files.push(path.join(cur, e.name));
    }
    for (let i = 0; i < files.length; i += LSTAT_BATCH) {
      if (i > 0 && stop()) return { ...out, complete: false };
      const stats = await Promise.allSettled(files.slice(i, i + LSTAT_BATCH).map((f) => fs.lstat(f)));
      for (const s of stats) {
        if (s.status === 'rejected') fail(s.reason);
        else if (s.value.isFile()) {
          out.bytes += s.value.size;
          out.files += 1;
        }
      }
    }
    if (capped) return { ...out, complete: false };
  }
  return out;
}

/**
 * Tổng byte các file dưới `dir` (không theo symlink / junction); lỗi đọc hoặc gốc không phải thư mục → ném (người gọi
 * giữ `null`). Gốc là liên kết → 0, không đi theo.
 */
export async function dirSize(dir: string): Promise<number> {
  return (await dirUsage(dir, { strict: true })).bytes;
}
