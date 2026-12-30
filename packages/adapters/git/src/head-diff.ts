// T-08-14: so cây với HEAD bằng cách băm lại mọi file đã track, chia cho nhiều process git (02 §6.4, F08 R1).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AbortSignalLike, ProcessResult } from '@aidev/contracts';
import { WorkspaceError, listAll, type GitClient } from './git.ts';
import { RepoObjectError, provenCommit } from './proven-objects.ts';
import { parseListing, rawTreesMatch, sameStage, treeMatches, type TreeListing } from './tree-hash.ts';

/** Trần số process git băm cùng lúc cho một cây. */
const MAX_HASH_WORKERS = 8;
/** Ít file hơn mức này cho mỗi process thì tiền tạo process lớn hơn phần lợi. */
const MIN_FILES_PER_WORKER = 1000;
/** Chia theo khối liền nhau (cùng thư mục), xoay vòng để file to không dồn vào một phần. */
const BLOCK = 64;

/**
 * Config cho index từng phần, đè config repo mà agent đặt được:
 * - `core.ignoreStat=true` làm `update-index --index-info` đánh assume-unchanged mọi mục → không file nào được so.
 * - `core.splitIndex=true` ghi phần chung của index vào gitdir, nơi các process chạy song song có thể xoá của nhau.
 * - `core.sparseCheckout` / `index.sparse`: index từng phần luôn liệt kê đủ từng file.
 */
const PART_CONFIG = ['core.ignoreStat=false', 'core.splitIndex=false', 'core.sparseCheckout=false', 'index.sparse=false'].flatMap((c) => ['-c', c]);

/** Index luôn liệt kê đủ từng file: dạng thưa ghi cả thư mục bằng một mục tree, và git đọc lại tree đó từ kho object. */
export const FULL_INDEX = ['-c', 'index.sparse=false'];

/** `ls-tree -r -z` của HEAD (`<mode> <type> <sha>\t<path>`), luôn đủ (`listAll`); HEAD chưa có (repo rỗng, git thoát 128) → null. */
export async function headTree(git: GitClient, dir: string, signal?: AbortSignalLike): Promise<string | null> {
  const res = await listAll(git, dir, ['ls-tree', '-r', '-z', '--full-tree', 'HEAD'], { signal, okCodes: [0, 128] });
  return res.exitCode === 0 ? res.stdout : null;
}

/**
 * Cây của commit `rev` (mặc định HEAD), đã chứng minh là cây có oid `root` (lấy từ commit đã kiểm mã băm): mọi thư mục dựng lại từ danh sách phải
 * đúng oid. Thư mục không khớp (tree cũ ghi mode không chuẩn, `ls-tree` không cho thấy) thì đọc nội dung thô để kiểm.
 * Không đọc được hay không khớp → null.
 */
export async function provenHeadTree(git: GitClient, dir: string, root: string, signal?: AbortSignalLike, rev = 'HEAD'): Promise<TreeListing | null> {
  return proveTree(git, dir, await rawTree(git, dir, signal, rev), root, signal);
}

/** Đọc cây của `rev` cho `proveTree`. Chưa kiểm gì, nên đọc được trước khi biết `rev` có phải commit thật. */
export function rawTree(git: GitClient, dir: string, signal?: AbortSignalLike, rev = 'HEAD'): Promise<ProcessResult> {
  return listAll(git, dir, ['ls-tree', '-r', '-t', '-z', '--full-tree', rev], { signal, stdoutEncoding: 'latin1', okCodes: [0, 1, 128] });
}

/** Kiểm kết quả của `rawTree` đúng là cây có oid `root` (`provenHeadTree`). */
export async function proveTree(git: GitClient, dir: string, res: ProcessResult, root: string, signal?: AbortSignalLike): Promise<TreeListing | null> {
  const opts = { signal, stdoutEncoding: 'latin1' } as const;
  const listing = res.exitCode === 0 ? parseListing(res.stdout, root) : null;
  const odd = listing?.trees.filter((t) => !treeMatches(t)) ?? [];
  if (listing === null || odd.length === 0) return listing;
  const raw = await listAll(git, dir, ['cat-file', '--batch'], { ...opts, okCodes: [0, 128], stdin: odd.map((t) => `${t.oid}\n`).join('') });
  return raw.exitCode === 0 && rawTreesMatch(odd, raw.stdout) ? listing : null;
}

/** Danh sách file của commit `sha` như git đang đọc, đã chứng minh từ `sha`; thiếu, hỏng hay lệch → `RepoObjectError`. */
export async function commitListing(git: GitClient, dir: string, sha: string, signal?: AbortSignalLike): Promise<TreeListing> {
  const { tree } = await provenCommit(git, dir, sha);
  const listing = await provenHeadTree(git, dir, tree, signal, sha);
  if (listing === null) throw new RepoObjectError(dir, `không đọc được cây của commit ${sha}`);
  return listing;
}

export function hashWorkers(files: number, cpus: number = os.availableParallelism()): number {
  return Math.max(1, Math.min(MAX_HASH_WORKERS, cpus, Math.floor(files / MIN_FILES_PER_WORKER)));
}

/** Đoạn đường dẫn rỗng / `.` / `..` (quét cả danh sách một lần; đường dẫn có tab có thể bị bắt nhầm, chỉ mất lượt nhanh). */
const ODD_SEGMENT = /[\t/]\.{0,2}[/\0]/;

/**
 * Chia bản ghi `ls-tree -z` thành `parts` phần (mặc định theo số file). `.gitattributes` nằm trong mọi phần: git đọc nó
 * từ index khi trên đĩa không có (worktree sparse), thiếu thì file bị băm sai filter / eol và có thể ra "sạch" giả.
 * null: cây nhỏ, không đáng chia; hoặc không dùng được để so: bản ghi cụt, đường dẫn trùng, hay đường dẫn git có thể hiểu
 * thành tên khác khi đọc lại (byte không phải UTF-8, `\` trên Windows, đoạn rỗng / `.` / `..`).
 */
export function splitTree(tree: string, parts?: number): string[][] | null {
  if (!tree.endsWith('\0') || tree.includes('\uFFFD') || tree.includes('\\') || ODD_SEGMENT.test(tree)) return null;
  const recs = tree.slice(0, -1).split('\0');
  const n = parts ?? hashWorkers(recs.length);
  if (n < 2) return null;
  const out: string[][] = Array.from({ length: n }, () => []);
  const seen = new Set<string>();
  let i = 0;
  for (const rec of recs) {
    const tab = rec.indexOf('\t');
    if (tab < 0) return null;
    seen.add(rec.slice(tab + 1));
    if (rec.endsWith('.gitattributes')) for (const part of out) part.push(rec);
    else out[Math.floor(i++ / BLOCK) % n]?.push(rec);
  }
  return seen.size === recs.length ? out : null;
}

/** Số mục ghi ở đầu file index (`DIRC`, version, số mục; uint32 big-endian). Không đọc được → -1. */
export function indexEntries(file: string): number {
  const head = Buffer.alloc(12);
  try {
    const fd = fs.openSync(file, 'r');
    try {
      return fs.readSync(fd, head, 0, 12, 0) === 12 && head.toString('latin1', 0, 4) === 'DIRC' ? head.readUInt32BE(8) : -1;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return -1;
  }
}

export interface HeadDiffOptions {
  /** Cây của HEAD (`headTree`, phải đủ file), để kiểm nhanh bằng nhiều process; không có thì chỉ so bằng một process. */
  tree?: string | null | undefined;
  /** Danh sách đã chứng minh (`TreeListing.stage`): index tạm của lượt một process phải khớp; không có thì không so. */
  stage?: string | undefined;
  /** Dòng thay đổi được bỏ qua (file ngoài cone của worktree sparse). */
  ignore?: ((line: string) => boolean) | undefined;
  signal?: AbortSignalLike | undefined;
}

/**
 * Một phần của cây có đúng HEAD không. Index tạm bắt đầu trống và chỉ nhận `records`, không có stat nên git băm từng file.
 * `update-index --index-info` lặng lẽ bỏ qua đường dẫn không hợp lệ; mỗi bản ghi thêm tối đa một mục, nên số mục bằng số
 * bản ghi nghĩa là không thiếu file nào.
 */
async function partClean(git: GitClient, dir: string, records: readonly string[], index: string, o: HeadDiffOptions): Promise<boolean> {
  const opts = { signal: o.signal, env: { GIT_INDEX_FILE: index } };
  await git.run(dir, [...PART_CONFIG, 'update-index', '-z', '--index-info'], { ...opts, stdin: records.map((r) => `${r}\0`).join('') });
  if (indexEntries(index) !== records.length) return false;
  // `--really-refresh`: so cả mục mang cờ assume-unchanged (lớp chặn thứ hai cho `core.ignoreStat`).
  const refresh = await listAll(git, dir, [...PART_CONFIG, 'update-index', '--really-refresh'], { ...opts, okCodes: [0, 1] });
  // Filter lỗi (vd đọc file nằm ở phần khác) mà không `required`: git in lỗi rồi băm byte thô, có thể ra "sạch" giả.
  if (refresh.stderr !== '') return false;
  if (refresh.exitCode === 0) return true;
  const { ignore } = o;
  if (ignore === undefined) return false;
  const res = await listAll(git, dir, [...PART_CONFIG, 'diff-files', '--name-status', '-z', '--no-renames', '--ignore-submodules=dirty'], opts);
  const f = res.stdout.split('\0');
  const lines = Array.from({ length: f.length >> 1 }, (_, i) => ` ${f[2 * i] ?? ''} ${f[2 * i + 1] ?? ''}`);
  // stderr: có file git không đọc được, `diff-files` bỏ qua nó.
  return res.stderr === '' && lines.length > 0 && lines.every(ignore);
}

/**
 * File mà git không đọc được trạng thái (lỗi khác "không có file"): `status` chỉ in lỗi ra stderr rồi bỏ qua, còn
 * `update-index --really-refresh` vẫn báo. Trả các file lệnh đó báo mà `changed` (các dòng của `status`) không có. Chỉ gọi khi
 * `status` có stderr, vì filter và cảnh báo của git cũng in ra đó.
 */
async function unreadable(git: GitClient, dir: string, changed: readonly string[], env: Readonly<Record<string, string>>, signal?: AbortSignalLike): Promise<string[]> {
  const res = await listAll(git, dir, [...FULL_INDEX, '-c', 'core.ignoreStat=false', 'update-index', '--really-refresh'], { signal, env, okCodes: [0, 1] });
  if (res.exitCode === 0) return [];
  const known = new Set(changed.map((rec) => rec.slice(3)));
  const suffix = ': needs update';
  const lines = res.stdout.split('\n').filter((l) => l !== '');
  const missed = lines.filter((l) => !(l.endsWith(suffix) && known.has(l.slice(0, -suffix.length))));
  if (missed.length > 0) return missed.map((l) => `?? ${l}`);
  // Tên file có xuống dòng tách thành nhiều dòng trùng tên file khác: số dòng phải khớp.
  return lines.length !== known.size ? ['?? (git không đọc được trạng thái của một số file)'] : [];
}

/**
 * Các file đã track khác HEAD (dòng `XY path` của `git status`), so trên index tạm dựng mới từ HEAD: không có stat hay cờ
 * nên git băm lại mọi file. Git băm tuần tự trong một process, nên cây lớn được kiểm trước bằng nhiều process
 * (`partClean`). Mọi phần sạch → cây sạch. Có phần khác, lỗi hay đáng ngờ → bỏ kết quả đó, một process so lại cả cây và
 * đó là kết luận.
 */
export async function diffFromHead(git: GitClient, dir: string, o: HeadDiffOptions = {}): Promise<string[]> {
  const { signal } = o;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-clean-index-'));
  try {
    const parts = splitTree(o.tree ?? '');
    if (parts !== null) {
      // Chờ mọi process xong rồi mới đi tiếp / xoá thư mục tạm: Windows không xoá được file đang mở.
      const done = await Promise.allSettled(parts.map((recs, k) => partClean(git, dir, recs, path.join(tmp, `index-${k}`), o)));
      if (done.every((r) => r.status === 'fulfilled' && r.value)) return [];
    }
    // Đã huỷ → runner từ chối chạy lệnh này, lỗi ném ra ngoài.
    const env = { GIT_INDEX_FILE: path.join(tmp, 'index') };
    await git.run(dir, [...FULL_INDEX, 'read-tree', 'HEAD'], { signal, env });
    if (o.stage !== undefined) {
      // `read-tree` đọc lại kho object, có thể gặp bản khác của cùng một tree.
      const list = await listAll(git, dir, [...FULL_INDEX, 'ls-files', '--stage', '-z'], { signal, env, stdoutEncoding: 'latin1' });
      if (!sameStage(list.stdout, o.stage)) throw new WorkspaceError('dirty_tree', `Không làm sạch '${dir}': kho object đọc ra cây khác với HEAD.`);
    }
    // `run` (không `out`): `out` cắt khoảng trắng đầu, làm hỏng cột `XY` của bản ghi đầu.
    const { stdout, stderr } = await listAll(git, dir, [...FULL_INDEX, 'status', '--porcelain=v1', '-z', '--untracked-files=no', '--ignore-submodules=dirty'], { signal, env });
    const changed = stdout.split('\0').filter((rec) => rec.length > 3);
    const unread = stderr === '' ? [] : await unreadable(git, dir, changed, env, signal);
    return [...unread, ...changed.filter((rec) => !(o.ignore?.(rec) ?? false))];
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
  }
}
