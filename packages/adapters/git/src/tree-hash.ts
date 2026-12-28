// Kiểm danh sách file của một commit bằng mã băm, trong JS, không chạy git (02 §6.4, INV-07): git không băm lại tree khi
// đọc, nên danh sách `ls-tree` chỉ tin được khi dựng lại đúng oid của từng thư mục, tới oid cây ghi trong commit.
// Mọi chuỗi vào / ra là latin1, mỗi ký tự một byte (đường dẫn trong git không nhất thiết là UTF-8).
import { createHash } from 'node:crypto';

export type ObjectType = 'blob' | 'commit' | 'tree';

/** Oid của object git (`<loại> <độ dài>\0<nội dung>`); thuật toán theo độ dài oid cần so (40 → SHA-1, 64 → SHA-256). */
export function objectHash(type: ObjectType, body: string, oidLength: number): string {
  const data = Buffer.from(body, 'latin1');
  return createHash(oidLength === 64 ? 'sha256' : 'sha1').update(`${type} ${data.length}\0`).update(data).digest('hex');
}

/** Oid cây ghi trong nội dung của một commit có oid dài `oidLength`; không có → null. */
export function treeOf(body: string, oidLength: number): string | null {
  const tree = /^tree ([0-9a-f]+)\n/.exec(body)?.[1];
  return tree?.length === oidLength ? tree : null;
}

/** Oid cây của commit `sha`, nếu `body` (`git cat-file commit`) đúng là nội dung của `sha`; không thì null. */
export function commitTree(sha: string, body: string): string | null {
  return objectHash('commit', body, sha.length) === sha ? treeOf(body, sha.length) : null;
}

/** Một mục của tree; `mode` dạng chuẩn 6 chữ số như `ls-tree` in. */
export interface Entry {
  mode: string;
  name: string;
  oid: string;
}

/** Một thư mục trong danh sách: oid nó phải có và các mục trực tiếp, theo thứ tự `ls-tree` in (thứ tự trong object). */
export interface ListedTree {
  oid: string;
  entries: Entry[];
}

export interface TreeListing {
  /** Mọi thư mục, gốc trước. */
  trees: ListedTree[];
  /** Danh sách không có mục tree, đúng dạng `ls-tree -r -z`. */
  files: string;
  /** Cùng danh sách, dạng `ls-files --stage -z` của index bằng đúng cây này. */
  stage: string;
}

/** Loại object của từng mode chuẩn; mode khác không có trong output của `ls-tree`. */
const TYPES: Readonly<Record<string, string>> = { '040000': 'tree', '100644': 'blob', '100755': 'blob', '120000': 'blob', '160000': 'commit' };

/**
 * Tách output `ls-tree -r -t -z` của cây có oid `root` thành từng thư mục. null: bản ghi lạ, hay đường dẫn không nằm trực
 * tiếp trong thư mục đang mở (tên rỗng / có `/`), khi đó danh sách không còn ứng với đúng một cây.
 */
export function parseListing(list: string, root: string): TreeListing | null {
  const top: ListedTree = { oid: root, entries: [] };
  const trees = [top];
  const open = [{ prefix: '', tree: top }];
  const files: string[] = [];
  const stage: string[] = [];
  const record = /([0-7]{6}) (blob|tree|commit) ([0-9a-f]+)\t([^\0]+)\0/y;
  while (record.lastIndex < list.length) {
    // Đọc theo chỉ số: tách mảng (`const [a, b] = …`) chậm hơn thấy rõ ở cây 50 000 file.
    const m = record.exec(list);
    const mode = m?.[1] ?? '';
    const type = m?.[2] ?? '';
    const oid = m?.[3] ?? '';
    const path = m?.[4] ?? '';
    if (m === null || TYPES[mode] !== type || oid.length !== root.length) return null;
    let dir = open.at(-1);
    while (dir !== undefined && !path.startsWith(dir.prefix)) {
      open.pop();
      dir = open.at(-1);
    }
    const name = path.slice(dir?.prefix.length);
    if (dir === undefined || name === '' || name.includes('/')) return null;
    dir.tree.entries.push({ mode, name, oid });
    if (type === 'tree') {
      const tree: ListedTree = { oid, entries: [] };
      trees.push(tree);
      open.push({ prefix: `${path}/`, tree });
    } else {
      files.push(m[0]);
      stage.push(`${mode} ${oid} 0\t${path}\0`);
    }
  }
  return { trees, files: files.join(''), stage: stage.join('') };
}

/** Các mục, ghi như git ghi vào object tree (mode không có số 0 đầu), có đúng oid của thư mục không. */
export function treeMatches({ oid, entries }: ListedTree): boolean {
  const body = entries.map((e) => `${e.mode.replace(/^0/, '')} ${e.name}\0${Buffer.from(e.oid, 'hex').toString('latin1')}`).join('');
  return objectHash('tree', body, oid.length) === oid;
}

/** Mode chuẩn như git đọc từ tree (`canon_mode`): tree cũ có thể ghi `100664`, `040000`… mà `ls-tree` in dạng chuẩn. */
function canonMode(raw: string): string {
  const mode = Number.parseInt(raw, 8);
  const kind = mode & 0o170000;
  if (kind === 0o100000) return mode & 0o100 ? '100755' : '100644';
  if (kind === 0o120000) return '120000';
  return kind === 0o040000 ? '040000' : '160000';
}

/** Các mục trong nội dung thô của một object tree; cụt hay lạ → null. */
export function parseTree(body: string, oidLength: number): Entry[] | null {
  const entries: Entry[] = [];
  const head = /([0-7]+) ([^\0]+)\0/y;
  for (let at = 0; at < body.length; ) {
    head.lastIndex = at;
    const [rec, raw = '', name = ''] = head.exec(body) ?? [];
    if (rec === undefined) return null;
    const start = at + rec.length;
    at = start + oidLength / 2;
    if (at > body.length) return null;
    entries.push({ mode: canonMode(raw), name, oid: Buffer.from(body.slice(start, at), 'latin1').toString('hex') });
  }
  return entries;
}

const sameEntry = (a: Entry, b: Entry | undefined): boolean => a.mode === b?.mode && a.name === b.name && a.oid === b.oid;

/** Object đọc từ kho mà nội dung đúng mã băm. */
export interface HashedObject {
  oid: string;
  type: ObjectType;
  body: string;
}

/** Các object trong output `cat-file --batch`; bỏ dòng báo thiếu và object có nội dung không đúng oid của nó. */
export function hashedObjects(batch: string): HashedObject[] {
  const found: HashedObject[] = [];
  for (let at = 0; at < batch.length; ) {
    const eol = batch.indexOf('\n', at);
    if (eol < 0) break;
    const [, oid = '', type, size] = /^([0-9a-f]+) (blob|commit|tree) (\d+)$/.exec(batch.slice(at, eol)) ?? [];
    at = eol + 1;
    if (type === undefined) continue;
    const body = batch.slice(at, at + Number(size));
    at += Number(size) + 1;
    if (objectHash(type as ObjectType, body, oid.length) === oid) found.push({ oid, type: type as ObjectType, body });
  }
  return found;
}

/** Nội dung từng object trong output `cat-file --batch` cho `oids` (cùng thứ tự), đã kiểm loại và mã băm; sai → null. */
function batchBodies(type: ObjectType, oids: readonly string[], batch: string): string[] | null {
  const byOid = new Map(hashedObjects(batch).filter((o) => o.type === type).map((o) => [o.oid, o.body]));
  const bodies = oids.map((oid) => byOid.get(oid));
  return bodies.every((b) => b !== undefined) ? bodies : null;
}

/** Output `cat-file --batch` cho `oids` có đủ và đúng nội dung của từng object không. */
export const batchMatches = (type: ObjectType, oids: readonly string[], batch: string): boolean => batchBodies(type, oids, batch) !== null;

/**
 * Các thư mục mà `treeMatches` không khớp vì object ghi mode không chuẩn: `batch` là output `cat-file --batch` cho oid của
 * chúng, cùng thứ tự. Nội dung thô phải đúng oid, và đọc ra đúng các mục đã liệt kê.
 */
export function rawTreesMatch(trees: readonly ListedTree[], batch: string): boolean {
  const bodies = batchBodies('tree', trees.map((t) => t.oid), batch);
  return bodies !== null && trees.every(({ oid, entries }, k) => {
    const real = parseTree(bodies[k] ?? '', oid.length);
    return real?.length === entries.length && entries.every((e, i) => sameEntry(e, real[i]));
  });
}

/** Hai danh sách `ls-files --stage -z` có cùng các mục không, không kể thứ tự. */
export function sameStage(a: string, b: string): boolean {
  const sorted = (list: string): string => list.split('\0').sort().join('\0');
  return a === b || (a.length === b.length && sorted(a) === sorted(b));
}

/** Chuỗi latin1 (mỗi ký tự một byte) → UTF-8, như output mặc định của runner. */
export const decodeUtf8 = (bytes: string): string => Buffer.from(bytes, 'latin1').toString('utf8');
