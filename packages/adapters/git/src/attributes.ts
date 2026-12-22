// Thuộc tính git trong cây (02 §6.4, INV-07): git so file với HEAD sau khi chuyển đổi theo thuộc tính (`ident`, `filter`,
// `working-tree-encoding`), nên "không khác HEAD" chỉ đáng tin khi thuộc tính đúng là của HEAD. `cleanTree` kiểm ở đây
// (`diffWithAttributes`):
// 1. Mọi `.gitattributes` có tác dụng lên file đã track là bản của HEAD (`attributeSources`).
// 2. File có `ident`: mọi đoạn git rút gọn trước khi băm chỉ chứa một mã băm (`identProblem`).
// Nguồn ngoài cây (`info/attributes`, file toàn cục, hệ thống) do `attributes-guard.ts` chụp và so quanh bước agent.
import fs from 'node:fs';
import path from 'node:path';
import type { AbortSignalLike } from '@aidev/contracts';
import { WorkspaceError, listAll, type GitClient } from './git.ts';
import { entryAt } from './gitlink-dir.ts';
import { FULL_INDEX } from './head-diff.ts';
import { batchMatches, decodeUtf8, objectHash } from './tree-hash.ts';

const NAME = '.gitattributes';

/** Đường dẫn latin1 (mỗi ký tự một byte) → đường dẫn thật dưới `root`; tên không phải ASCII giữ đúng byte, trừ Windows. */
function onDisk(root: string, rel: string): string | Buffer {
  if (!/[^\0-\x7f]/.test(rel)) return `${root}${path.sep}${rel}`;
  if (process.platform === 'win32') return `${root}${path.sep}${decodeUtf8(rel)}`;
  return Buffer.concat([Buffer.from(root), Buffer.from(`/${rel}`, 'latin1')]);
}

interface Blob {
  mode: string;
  oid: string;
}

interface Tracked {
  /** Thư mục chứa file đã track ở mọi cấp dưới nó: `''` là gốc, còn lại kết thúc bằng `/`. */
  dirs: Set<string>;
  /** File đã track (không gồm submodule), theo thứ tự của danh sách. */
  files: string[];
  /** Các file tên `.gitattributes`, kể cả viết hoa khác (hệ file không phân biệt hoa thường). */
  attrs: Map<string, Blob>;
}

/** Thư mục chứa file / thư mục cha của thư mục (thư mục kết thúc bằng `/`, gốc là `''`). */
const dirOf = (file: string): string => file.slice(0, file.lastIndexOf('/') + 1);
const parentOf = (dir: string): string => dirOf(dir.slice(0, -1));

/** Thêm `dir` và mọi thư mục cha. */
function addDirs(dirs: Set<string>, dir: string): void {
  for (let d = dir; !dirs.has(d); d = parentOf(d)) dirs.add(d);
}

/** Tách `TreeListing.stage` (`<mode> <oid> 0\t<path>`, latin1). */
export function trackedFiles(stage: string): Tracked {
  const out: Tracked = { dirs: new Set(), files: [], attrs: new Map() };
  let last: string | undefined;
  for (const rec of stage.split('\0')) {
    const tab = rec.indexOf('\t');
    if (tab < 0 || rec.startsWith('160000 ')) continue;
    const file = rec.slice(tab + 1);
    out.files.push(file);
    const dir = dirOf(file);
    if (file.slice(dir.length).toLowerCase() === NAME) out.attrs.set(file, { mode: rec.slice(0, 6), oid: rec.slice(7, tab - 2) });
    if (dir !== last) addDirs(out.dirs, dir);
    last = dir;
  }
  return out;
}

/**
 * Nội dung trên đĩa (latin1) là của blob `oid`: đúng byte, hay chỉ khác CRLF / LF và `$Id$` đã được checkout điền mã băm.
 * So trong JS, không qua git: chính file này quyết định git chuyển đổi nó thế nào.
 */
function isBlob(content: string, oid: string): boolean {
  const same = (text: string): boolean => objectHash('blob', text, oid.length) === oid;
  const lf = content.replaceAll('\r\n', '\n');
  return same(content) || same(lf.replace(/\$Id: (?:[0-9a-f]{40}|[0-9a-f]{64}) \$/g, '$Id$'));
}

/** Blob của HEAD ứng với file attributes thấy trên đĩa ở `dir`; tên trên đĩa viết hoa khác thì lấy đúng mục cùng tên. */
function headBlob(root: string, dir: string, attrs: Tracked['attrs']): Blob | undefined {
  const exact = attrs.get(dir + NAME);
  if (exact !== undefined) return exact;
  const names = fs.readdirSync(onDisk(root, dir), 'latin1').filter((n) => n.toLowerCase() === NAME);
  // Hệ file phân biệt hoa thường mà có đúng tên này: git dùng nó, còn HEAD không có.
  return names.length === 1 && names[0] !== NAME ? attrs.get(dir + (names[0] ?? '')) : undefined;
}

/** File attributes trên đĩa ở `dir` có phải bản của HEAD không; thư mục cùng tên thì git không đọc. */
function sameAsHead(root: string, dir: string, st: fs.Stats, attrs: Tracked['attrs']): boolean {
  if (st.isDirectory()) return true;
  const blob = headBlob(root, dir, attrs);
  if (blob === undefined) return false;
  const file = onDisk(root, dir + NAME);
  if (st.isSymbolicLink()) return blob.mode === '120000' && isBlob(fs.readlinkSync(file, 'latin1'), blob.oid);
  return st.isFile() && isBlob(fs.readFileSync(file, 'latin1'), blob.oid);
}

/** Các file trong `files` có trên đĩa (hay không xem được). Thư mục không có thì bỏ qua cả nhánh, không hỏi từng file. */
function presentFiles(root: string, files: readonly string[]): string[] {
  const dirs = new Map<string, boolean>([['', true]]);
  const has = (dir: string): boolean => {
    const known = dirs.get(dir);
    if (known !== undefined) return known;
    const found = has(parentOf(dir)) && entryAt(onDisk(root, dir)) !== null;
    dirs.set(dir, found);
    return found;
  };
  return files.filter((f) => has(dirOf(f)) && entryAt(onDisk(root, f)) !== null);
}

export interface AttributeSources {
  /** Lý do từ chối, hay null. */
  problem: string | null;
  /** File đã track có trên đĩa; null: `.gitattributes` nào của HEAD cũng có trên đĩa nên không cần tách riêng. */
  present: string[] | null;
}

/**
 * Kiểm mọi `.gitattributes` ở thư mục có file đã track dưới nó, trước khi so và trước khi xoá gì:
 * - Có trên đĩa: HEAD phải có, cùng nội dung (kể cả file chưa track hay bị ignore: `git clean` chạy sau bước so).
 * - Chỉ có trong HEAD (worktree sparse): git đọc từ kho object, nên nội dung ở đó phải đúng mã băm. Chỉ đọc khi có file
 *   trên đĩa chịu ảnh hưởng, để partial clone không phải tải thêm.
 * `stage`: danh sách đã chứng minh của HEAD (`TreeListing.stage`).
 */
export async function attributeSources(git: GitClient, dir: string, stage: string, signal?: AbortSignalLike): Promise<AttributeSources> {
  const t = trackedFiles(stage);
  const missing: string[] = [];
  const bad = (problem: string): AttributeSources => ({ problem, present: null });
  for (const d of t.dirs) {
    const st = entryAt(onDisk(dir, d + NAME));
    const shown = `'${decodeUtf8(d + NAME)}'`;
    if (st === 'error') return bad(`không đọc được ${shown}`);
    if (st === null) {
      if (t.attrs.has(d + NAME)) missing.push(d);
      continue;
    }
    try {
      if (!sameAsHead(dir, d, st, t.attrs)) return bad(`${shown} trên đĩa không phải bản của HEAD; commit hoặc xoá file này`);
    } catch {
      return bad(`không đọc được ${shown}`);
    }
  }
  if (missing.length === 0) return { problem: null, present: null };
  const present = presentFiles(dir, t.files);
  const used = new Set<string>();
  for (const f of present) addDirs(used, dirOf(f));
  const oids = [...new Set(missing.filter((d) => used.has(d)).map((d) => t.attrs.get(d + NAME)?.oid ?? ''))];
  if (oids.length === 0) return { problem: null, present };
  const raw = await listAll(git, dir, ['cat-file', '--batch'], { signal, stdoutEncoding: 'latin1', okCodes: [0, 128], stdin: oids.map((o) => `${o}\n`).join('') });
  if (raw.exitCode === 0 && batchMatches('blob', oids, raw.stdout)) return { problem: null, present };
  return bad(`nội dung ${NAME} của HEAD trong kho object không đọc được hoặc không khớp mã băm`);
}

/**
 * Có đoạn `$Id: … $` nào khác `$Id: <mã băm> $` mà git sẽ rút thành `$Id$` trước khi băm không. Đúng quy tắc của git
 * (`ident_to_git`): từ `$Id:` tới `$` kế tiếp, không qua xuống dòng.
 */
export function hasOddIdent(text: string): boolean {
  const start = /\$Id:/g;
  for (let m = start.exec(text); m !== null; m = start.exec(text)) {
    const end = text.indexOf('$', start.lastIndex);
    if (end < 0) return false;
    const inner = text.slice(start.lastIndex, end);
    // Có xuống dòng: git bỏ qua đoạn này, và `$` ở `end` có thể mở đoạn khác.
    if (inner.includes('\n')) start.lastIndex = end;
    else if (/^ (?:[0-9a-f]{40}|[0-9a-f]{64}) $/.test(inner)) start.lastIndex = end + 1;
    else return true;
  }
  return false;
}

/** Giá trị thuộc tính `name` của từng file, theo git (`check-attr`). Tên không phải UTF-8 không đưa được qua stdin → không có. */
async function attributeOf(git: GitClient, dir: string, name: string, files: readonly string[], signal?: AbortSignalLike): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (files.length === 0) return out;
  const asked = files.filter((f) => !decodeUtf8(f).includes('\uFFFD'));
  const res = await listAll(git, dir, [...FULL_INDEX, 'check-attr', '-z', '--stdin', name], { signal, stdoutEncoding: 'latin1', stdin: asked.map((f) => `${decodeUtf8(f)}\0`).join('') });
  const f = res.stdout.split('\0');
  for (let i = 0; i + 2 < f.length; i += 3) out.set(f[i] ?? '', f[i + 2] ?? '');
  return out;
}

/**
 * File đã track có `ident` bật, từ mọi nguồn, theo chính git. Hỏi git luôn (một process), không dò chữ `ident` trong từng
 * nguồn: tìm đường dẫn các nguồn ngoài cây đã tốn chừng đó process. Có danh sách `present` thì chỉ hỏi các file đó, để git
 * không đọc `.gitattributes` của HEAD ở nơi không có file nào trên đĩa (partial clone sẽ phải tải về).
 */
async function identFiles(git: GitClient, dir: string, present: readonly string[] | null, signal?: AbortSignalLike): Promise<string[]> {
  if (present === null) {
    const { stdout } = await listAll(git, dir, [...FULL_INDEX, 'ls-files', '-z', '--', ':(attr:ident)'], { signal, stdoutEncoding: 'latin1' });
    return stdout.split('\0').filter((f) => f !== '');
  }
  const values = await attributeOf(git, dir, 'ident', present, signal);
  return present.filter((f) => (values.get(f) ?? 'set') === 'set');
}

/**
 * File có `ident` mà trên đĩa có đoạn git sẽ bỏ qua khi so. Mã băm cũ còn lại sau khi sửa rồi commit là hợp lệ. Trả lý do
 * từ chối, hay null.
 */
async function identProblem(git: GitClient, dir: string, present: readonly string[] | null, signal?: AbortSignalLike): Promise<string | null> {
  for (const rel of await identFiles(git, dir, present, signal)) {
    const shown = `'${decodeUtf8(rel)}'`;
    const st = entryAt(onDisk(dir, rel));
    if (st === null || (st !== 'error' && !st.isFile())) continue;
    let text: string;
    try {
      if (st === 'error') return `không đọc được ${shown}`;
      text = fs.readFileSync(onDisk(dir, rel), 'latin1');
    } catch {
      return `không đọc được ${shown}`;
    }
    // Git đổi UTF-16 / UTF-32 sang UTF-8 trước khi rút gọn.
    const wide = !hasOddIdent(text) && text.includes('\0') && hasOddIdent(text.replaceAll('\0', ''));
    const encoding = wide ? ((await attributeOf(git, dir, 'working-tree-encoding', [rel], signal)).get(rel) ?? 'set') : 'unset';
    if (hasOddIdent(text) || !['unset', 'unspecified'].includes(encoding)) return `${shown} có đoạn $Id: … $ khác bản checkout của HEAD`;
  }
  return null;
}

/**
 * Bước so cây với HEAD (`compare`, trả các dòng thay đổi) kèm phép kiểm thuộc tính: trước đó nguồn thuộc tính phải là của
 * HEAD, song song với nó kiểm file có `ident`. Thuộc tính sai → `WorkspaceError` `dirty_tree`; có dòng thay đổi thì trả
 * các dòng đó trước.
 */
export async function diffWithAttributes(git: GitClient, dir: string, stage: string, compare: () => Promise<string[]>, signal?: AbortSignalLike): Promise<string[]> {
  const { problem, present } = await attributeSources(git, dir, stage, signal);
  if (problem !== null) throw new WorkspaceError('dirty_tree', `Thuộc tính git của cây không đúng HEAD (${dir}): ${problem}`);
  // Chờ cả hai xong rồi mới ném lỗi: không để process git nào còn chạy trên cây.
  const [diff, ident] = await Promise.allSettled([compare(), identProblem(git, dir, present, signal)]);
  if (diff.status === 'rejected') throw diff.reason;
  if (diff.value.length > 0) return diff.value;
  if (ident.status === 'rejected') throw ident.reason;
  if (ident.value !== null) throw new WorkspaceError('dirty_tree', `Cây khác bản checkout của HEAD (${dir}): ${ident.value}`);
  return [];
}
