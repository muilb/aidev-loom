// T-08-14: so cây với HEAD bằng cách băm lại mọi file đã track, chia cho nhiều process git (02 §6.4, F08 R1).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AbortSignalLike } from '@aidev/contracts';
import type { GitClient } from './git.ts';

/** Trần số process git băm cùng lúc cho một cây. */
const MAX_HASH_WORKERS = 8;
/** Ít file hơn mức này cho mỗi process thì tiền tạo process lớn hơn phần lợi. */
const MIN_FILES_PER_WORKER = 1000;
/** Chia theo khối liền nhau (cùng thư mục), xoay vòng để file to không dồn vào một phần. */
const BLOCK = 64;

/**
 * Config cho index tạm, đè config repo mà agent đặt được:
 * - `core.ignoreStat=true` làm `update-index` đánh assume-unchanged mục nó thêm. Ở đây index dựng bằng `read-tree`, không
 *   thêm mục nào bằng `update-index`; vẫn tắt để không phụ thuộc điều đó.
 * - `core.splitIndex=true` ghi phần chung của index vào gitdir, nơi các process chạy song song có thể xoá của nhau.
 * - `core.sparseCheckout=true` làm git tự gỡ cờ skip-worktree của file có trên đĩa (các phần làm trùng việc nhau).
 * `index.skipHash`: bỏ checksum của index tạm cho nhanh (git cũ hơn 2.40 không biết khoá này thì bỏ qua).
 */
const INDEX_CONFIG = ['core.ignoreStat=false', 'core.splitIndex=false', 'core.sparseCheckout=false', 'index.skipHash=true'].flatMap((c) => ['-c', c]);
const STATUS = [...INDEX_CONFIG, 'status', '--porcelain=v1', '-z', '--untracked-files=no', '--ignore-submodules=dirty'];

/**
 * `ls-tree -r -z` của HEAD (`<mode> <type> <sha>\t<path>`). `complete` = false khi HEAD chưa có (repo rỗng, git thoát
 * 128) hoặc runner cắt output (chỉ giữ phần cuối, `truncated`): danh sách thiếu, không dùng để chia việc.
 */
export async function headTree(git: GitClient, dir: string, signal?: AbortSignalLike): Promise<{ out: string; complete: boolean }> {
  const res = await git.run(dir, ['ls-tree', '-r', '-z', '--full-tree', 'HEAD'], { signal, okCodes: [0, 128] });
  const ok = res.exitCode === 0;
  return { out: ok ? res.stdout : '', complete: ok && !res.truncated };
}

export function hashWorkers(files: number, cpus: number = os.availableParallelism()): number {
  return Math.max(1, Math.min(MAX_HASH_WORKERS, cpus, Math.floor(files / MIN_FILES_PER_WORKER)));
}

/**
 * Đường dẫn chia được, mỗi đường dẫn một lần (đường dẫn trùng sẽ bị mọi phần bỏ qua). Loại đường dẫn mà git có thể hiểu
 * thành tên khác khi đọc lại từ stdin: byte không phải UTF-8 (U+FFFD), `\` (Windows đổi thành `/`), đoạn rỗng / `.` / `..`.
 */
export function splittablePaths(tree: string): string[] {
  const paths = new Set<string>();
  for (const rec of tree.split('\0')) {
    const tab = rec.indexOf('\t');
    const p = rec.slice(tab + 1);
    if (tab >= 0 && !/[\uFFFD\\]|(^|\/)\.{0,2}(\/|$)/.test(p)) paths.add(p);
  }
  return [...paths];
}

/** Với mỗi phần: các đường dẫn thuộc phần khác, tức những file phần này không băm. Mỗi đường dẫn thiếu trong đúng một phần. */
export function skipLists(paths: readonly string[], parts: number): string[][] {
  return Array.from({ length: parts }, (_, k) => paths.filter((_p, i) => Math.floor(i / BLOCK) % parts !== k));
}

export interface HeadDiffOptions {
  /** Cây của HEAD (`headTree`, đủ). Chỉ để chia việc; thiếu thì so bằng một process. */
  tree?: string | undefined;
  /** Dòng thay đổi được bỏ qua (file ngoài cone của worktree sparse). */
  ignore?: ((line: string) => boolean) | undefined;
  signal?: AbortSignalLike | undefined;
}

/**
 * Các file đã track khác HEAD (dòng `XY path` của `git status`), so trên index tạm dựng bằng `read-tree HEAD`: không có
 * stat hay cờ nên git băm lại mọi file. Git băm tuần tự trong một process, nên cây lớn được kiểm trước bằng nhiều process:
 * mỗi process một bản chép của index tạm, đánh skip-worktree các file thuộc phần khác. Danh sách chia chỉ bớt việc: file
 * không có trong đó thì không mang cờ, và mọi phần đều kiểm nó.
 * Mọi phần sạch → cây sạch. Có phần thấy khác hoặc lỗi (vd filter không chạy song song được) → một process so lại cả cây
 * và kết quả đó là kết luận.
 */
export async function diffFromHead(git: GitClient, dir: string, o: HeadDiffOptions = {}): Promise<string[]> {
  const { signal } = o;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-clean-index-'));
  const base = path.join(tmp, 'index');
  const status = async (index: string): Promise<string[]> => {
    // `run` (không `out`): `out` cắt khoảng trắng đầu, làm hỏng cột `XY` của bản ghi đầu.
    const res = await git.run(dir, STATUS, { signal, env: { GIT_INDEX_FILE: index, GIT_OPTIONAL_LOCKS: '0' } });
    const changed = res.stdout.split('\0').filter((rec) => rec.length > 3 && !(o.ignore?.(rec) ?? false));
    // Output bị cắt mất phần đầu: dòng còn lại có thể đều được bỏ qua, nên không coi là sạch.
    return res.truncated && changed.length === 0 ? ['?? (danh sách thay đổi quá dài, bị cắt)'] : changed;
  };
  const partClean = async (skip: readonly string[], k: number): Promise<boolean> => {
    const index = `${base}-${k}`;
    await fs.promises.copyFile(base, index);
    const stdin = skip.map((p) => `${p}\0`).join('');
    await git.run(dir, [...INDEX_CONFIG, 'update-index', '--skip-worktree', '-z', '--stdin'], { signal, env: { GIT_INDEX_FILE: index }, stdin });
    return (await status(index)).length === 0;
  };
  try {
    await git.run(dir, [...INDEX_CONFIG, 'read-tree', 'HEAD'], { signal, env: { GIT_INDEX_FILE: base } });
    const paths = splittablePaths(o.tree ?? '');
    const parts = hashWorkers(paths.length);
    if (parts > 1) {
      // Chờ mọi process xong rồi mới đi tiếp / xoá thư mục tạm: Windows không xoá được file đang mở.
      const done = await Promise.allSettled(skipLists(paths, parts).map(partClean));
      if (done.every((r) => r.status === 'fulfilled' && r.value)) return [];
    }
    // Đã huỷ → runner từ chối chạy lệnh này, lỗi ném ra ngoài.
    return await status(base);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
  }
}
