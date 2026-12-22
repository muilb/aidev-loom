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
 * Config repo mà agent đặt được, ép về giá trị an toàn cho index tạm:
 * - `core.ignoreStat=true` làm `update-index --index-info` đánh assume-unchanged mọi mục → không file nào bị so.
 * - `core.splitIndex=true` ghi phần chung của index vào gitdir, nơi các process chạy song song có thể xoá của nhau.
 */
const INDEX_CONFIG = ['-c', 'core.ignoreStat=false', '-c', 'core.splitIndex=false'];

/** `ls-tree -r -z` của HEAD (`<mode> <type> <sha>\t<path>`); HEAD chưa có (repo rỗng, git thoát 128) → null. */
export async function headTree(git: GitClient, dir: string, signal?: AbortSignalLike): Promise<string | null> {
  const res = await git.run(dir, ['ls-tree', '-r', '-z', '--full-tree', 'HEAD'], { signal, okCodes: [0, 128] });
  return res.exitCode === 0 ? res.stdout : null;
}

export function hashWorkers(files: number, cpus: number = os.availableParallelism()): number {
  return Math.max(1, Math.min(MAX_HASH_WORKERS, cpus, Math.floor(files / MIN_FILES_PER_WORKER)));
}

/**
 * Chia bản ghi `ls-tree -z` thành `parts` phần; mỗi bản ghi nằm trong ít nhất một phần. `.gitattributes` nằm trong mọi
 * phần: git đọc nó từ index khi trên đĩa không có (worktree sparse), thiếu thì file bị băm sai filter / eol.
 */
export function splitTree(tree: string, parts: number): string[] {
  const out: string[][] = Array.from({ length: parts }, () => []);
  let n = 0;
  for (const rec of tree.split('\0')) {
    if (rec === '') continue;
    if (/[\t/]\.gitattributes$/i.test(rec)) for (const p of out) p.push(rec);
    else out[Math.floor(n++ / BLOCK) % parts]?.push(rec);
  }
  return out.map((recs) => recs.map((r) => `${r}\0`).join(''));
}

/** Một phần của cây: index tạm chỉ chứa các mục trong `records`, không có stat nên git phải đọc và băm từng file. */
async function diffPart(git: GitClient, dir: string, records: string, index: string, signal?: AbortSignalLike): Promise<string[]> {
  const env = { GIT_INDEX_FILE: index };
  await git.run(dir, [...INDEX_CONFIG, 'update-index', '-z', '--index-info'], { signal, env, stdin: records });
  // `--really-refresh`: so cả mục mang cờ assume-unchanged (lớp chặn thứ hai cho `core.ignoreStat`).
  const res = await git.run(dir, [...INDEX_CONFIG, 'update-index', '--really-refresh'], { signal, env, okCodes: [0, 1] });
  if (res.exitCode === 0) return [];
  const { stdout } = await git.run(dir, [...INDEX_CONFIG, 'diff-files', '--name-status', '-z', '--no-renames', '--ignore-submodules=dirty'], { signal, env });
  const f = stdout.split('\0');
  const changed: string[] = [];
  for (let i = 0; i + 1 < f.length; i += 2) changed.push(` ${f[i] ?? ''} ${f[i + 1] ?? ''}`);
  // Git báo có file khác mà không liệt kê được: coi là khác, không coi là sạch.
  return changed.length > 0 ? changed : ['?? (git báo cây khác HEAD nhưng không liệt kê được file)'];
}

/** Một process, index dựng bằng `read-tree`: cho HEAD chưa có (git báo lỗi) và đường dẫn không phải UTF-8. */
async function diffWhole(git: GitClient, dir: string, index: string, signal?: AbortSignalLike): Promise<string[]> {
  const env = { GIT_INDEX_FILE: index };
  await git.run(dir, ['read-tree', 'HEAD'], { signal, env });
  // `run` (không `out`): `out` cắt khoảng trắng đầu, làm hỏng cột `XY` của bản ghi đầu.
  const { stdout } = await git.run(dir, ['status', '--porcelain=v1', '-z', '--untracked-files=no', '--ignore-submodules=dirty'], { signal, env });
  return stdout.split('\0').filter((rec) => rec.length > 3);
}

/**
 * Các file đã track khác HEAD (dòng `XY path`, thứ tự theo đường dẫn). Không dùng index thật: index tạm dựng từ `tree`
 * (`headTree`) không có thông tin stat hay cờ nên git băm lại mọi file. Git băm tuần tự trong một process, nên chia cây
 * thành nhiều index tạm và chạy song song; filter, eol, mode, symlink, submodule vẫn do git so như `git status`.
 */
export async function diffFromHead(git: GitClient, dir: string, tree: string | null, signal?: AbortSignalLike): Promise<string[]> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-clean-index-'));
  try {
    // U+FFFD: đường dẫn không phải UTF-8 đã mất byte khi giải mã, không ghi lại vào index được.
    if (tree === null || tree.includes('\uFFFD')) return await diffWhole(git, dir, path.join(tmp, 'index'), signal);
    const parts = splitTree(tree, hashWorkers(tree.split('\0').length - 1));
    // Chờ mọi process xong rồi mới báo lỗi / xoá thư mục tạm: Windows không xoá được file đang mở.
    const done = await Promise.allSettled(parts.map((p, i) => diffPart(git, dir, p, path.join(tmp, `index-${i}`), signal)));
    const changed = new Set<string>();
    for (const r of done) {
      if (r.status === 'rejected') throw r.reason;
      for (const line of r.value) changed.add(line);
    }
    return [...changed].sort((a, b) => (a.slice(3) < b.slice(3) ? -1 : 1));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
