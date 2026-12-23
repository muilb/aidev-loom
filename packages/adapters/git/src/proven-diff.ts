// So hai cây và đọc lịch sử theo sha đã chốt, trên object đã kiểm mã băm (F08 R8, R11, INV-06; T-08-07). Danh sách thay đổi tính
// từ các tree đã kiểm (`proven-objects.ts`). Đổi tên, số dòng và patch vẫn do `git diff` tính để kết quả như trước, nhưng git
// chạy trên một kho object tạm chỉ gồm object của diff này, được `index-pack` băm lại từ nội dung lúc nạp.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AbortSignalLike } from '@aidev/contracts';
import { WorkspaceError, listAll, type GitClient, type GitRunOptions } from './git.ts';
import { MAX_DEPTH, MAX_ENTRIES, RepoObjectError, TREE_MODE, provenCommits, treeEntries } from './proven-objects.ts';
import { decodeUtf8, type Entry } from './tree-hash.ts';

type Side = Pick<Entry, 'mode' | 'oid'>;

/** Một đường dẫn (không phải thư mục) khác nhau giữa hai cây; null = phía đó không có. */
export interface TreeChange {
  path: string;
  before: Side | null;
  after: Side | null;
}

export interface TreePair {
  /** Oid cây gốc; null = cây rỗng. */
  before: string | null;
  after: string | null;
}

export interface ComparedTrees {
  /** Theo thứ tự đường dẫn như git. */
  changes: TreeChange[];
  /** Mọi tree đã đọc để so. */
  trees: Set<string>;
  /** Blob `.gitattributes` trong các tree đó. */
  attributes: Set<string>;
}

const GITLINK = '160000';
/** Oid của `e` khi nó là thư mục. */
const treeOid = (e: Side | undefined): string | null => (e?.mode === TREE_MODE ? e.oid : null);
/** `e` khi nó không phải thư mục. */
const leaf = (e: Side | undefined): Side | null => (e === undefined || e.mode === TREE_MODE ? null : { mode: e.mode, oid: e.oid });

/** Đọc object dùng chung cho mọi bên gọi nên không huỷ giữa chừng: chỉ dừng giữa các bước. */
export function stopIfAborted(signal: AbortSignalLike | undefined): void {
  if (signal?.aborted) throw new WorkspaceError('git_failed', 'Đã huỷ khi đọc kho git');
}
const byPath = (a: { path: string }, b: { path: string }): number => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/** So từng cặp cây. Chỉ đọc thư mục có oid khác nhau; mọi cặp đi cùng lúc, mỗi tầng thư mục một lần đọc. */
export async function compareTrees(git: GitClient, root: string, pairs: readonly TreePair[], signal?: AbortSignalLike): Promise<ComparedTrees[]> {
  const out = pairs.map((): ComparedTrees => ({ changes: [], trees: new Set(), attributes: new Set() }));
  // `path` ở đây là byte (latin1): so và sắp xếp như git.
  let level = pairs.flatMap((p, i) => (p.before === p.after ? [] : [{ ...p, to: out[i] as ComparedTrees, path: '' }]));
  let found = 0;
  for (let depth = 0; level.length > 0; depth++) {
    stopIfAborted(signal);
    if (depth > MAX_DEPTH) throw new WorkspaceError('git_failed', 'So hai commit: thư mục lồng quá sâu');
    const oids = [...new Set(level.flatMap((l) => [l.before, l.after]).filter((o) => o !== null))];
    const read = await treeEntries(git, root, oids);
    const entries = new Map(oids.map((oid, i) => [oid, new Map((read[i] ?? []).map((e) => [e.name, e]))]));
    const next: typeof level = [];
    for (const { before, after, to, path: dir } of level) {
      const [a, b] = [before, after].map((oid) => entries.get(oid ?? '') ?? new Map<string, Entry>()) as [Map<string, Entry>, Map<string, Entry>];
      for (const oid of [before, after]) if (oid !== null) to.trees.add(oid);
      for (const e of [a.get('.gitattributes'), b.get('.gitattributes')]) if (e?.mode.startsWith('100')) to.attributes.add(e.oid);
      for (const name of new Set([...a.keys(), ...b.keys()])) {
        const [x, y] = [a.get(name), b.get(name)];
        if (x?.oid === y?.oid && x?.mode === y?.mode) continue;
        if (++found > MAX_ENTRIES) throw new WorkspaceError('git_failed', 'So hai commit: quá nhiều file khác nhau, danh sách không đầy đủ');
        const at = dir + name;
        const [subA, subB] = [treeOid(x), treeOid(y)];
        if (subA !== null || subB !== null) next.push({ before: subA, after: subB, to, path: `${at}/` });
        const [old, now] = [leaf(x), leaf(y)];
        if (old !== null || now !== null) to.changes.push({ path: at, before: old, after: now });
      }
    }
    level = next;
  }
  for (const o of out) o.changes = o.changes.sort(byPath).map((c) => ({ ...c, path: decodeUtf8(c.path) }));
  return out;
}

/** Hai cây gốc của hai commit và khác biệt giữa chúng. */
export interface ProvenRange {
  from: string;
  to: string;
  compared: ComparedTrees;
}

export async function compareCommits(git: GitClient, dir: string, from: string, to: string, signal?: AbortSignalLike): Promise<ProvenRange> {
  stopIfAborted(signal);
  const [a, b] = (await provenCommits(git, dir, [from, to])).map((c) => c.tree) as [string, string];
  const [compared] = (await compareTrees(git, dir, [{ before: a, after: b }], signal)) as [ComparedTrees];
  return { from: a, to: b, compared };
}

/** Xoá thư mục tạm; file pack để chỉ đọc, Windows không xoá được file chỉ đọc. */
function removeStore(tmp: string): void {
  for (const f of fs.readdirSync(tmp, { recursive: true, withFileTypes: true })) if (f.isFile()) fs.chmodSync(path.join(f.parentPath, f.name), 0o600);
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
}

/**
 * Nạp `oids` vào kho tạm `tmp`: `pack-objects` chép từ kho của repo, `index-pack` lập chỉ mục theo mã băm tính từ chính nội dung
 * đã chép. Object thiếu, hay có nội dung khác (nên mang oid khác) → `RepoObjectError`.
 */
async function fillStore(git: GitClient, dir: string, tmp: string, stored: GitClient, oids: readonly string[], signal?: AbortSignalLike): Promise<void> {
  const stdin = oids.map((oid) => `${oid}\n`).join('');
  const made = await git.run(dir, ['-c', 'pack.packSizeLimit=0', 'pack-objects', '-q', '--window=0', '--compression=1', path.join(tmp, 'in')], { signal, stdin, okCodes: [0, 128] });
  const name = made.stdout.trim();
  if (made.exitCode !== 0 || !/^[0-9a-f]+$/.test(name)) throw new RepoObjectError(dir, `không đọc được dữ liệu của hai commit cần so (${made.stderr.trim()})`);
  const pack = path.join(tmp, 'pack', `pack-${name}.pack`);
  fs.mkdirSync(path.dirname(pack));
  fs.renameSync(path.join(tmp, `in-${name}.pack`), pack);
  const indexed = await stored.run(dir, ['index-pack', '-o', pack.replace(/pack$/, 'idx'), pack], { signal, okCodes: [0, 128] });
  if (indexed.exitCode !== 0) throw new RepoObjectError(dir, `không đọc được dữ liệu của hai commit cần so (${indexed.stderr.trim()})`);
  const have = await listAll(stored, dir, ['cat-file', '--batch-check=%(objectname)', '--buffer'], { signal, stdin, okCodes: [0, 128] });
  const lines = have.stdout.split('\n');
  const lost = oids.findIndex((oid, i) => lines[i] !== oid);
  if (lost >= 0) throw new RepoObjectError(dir, `nội dung của ${oids[lost] ?? ''} không đúng mã băm`);
}

/**
 * Chạy `fn` với client git chỉ thấy object của `range`, đã kiểm mã băm: mọi tree khác nhau, và nội dung các file đổi mà `want`
 * nhận (mặc định tất cả). Config và thuộc tính vẫn của repo.
 */
export async function withDiffStore<T>(git: GitClient, dir: string, range: ProvenRange, o: { signal?: AbortSignalLike | undefined; want?: (path: string) => boolean }, fn: (stored: GitClient) => Promise<T>): Promise<T> {
  const { changes, trees, attributes } = range.compared;
  const blobs = changes.filter((c) => o.want?.(c.path) ?? true).flatMap((c) => [c.before, c.after]).flatMap((s) => (s === null || s.mode === GITLINK ? [] : [s.oid]));
  const oids = [...new Set([range.from, range.to, ...trees, ...attributes, ...blobs])];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-diff-'));
  const env = { GIT_OBJECT_DIRECTORY: tmp };
  const inStore = (opts: GitRunOptions = {}): GitRunOptions => ({ ...opts, env: { ...opts.env, ...env } });
  const stored: GitClient = { run: (cwd, args, opts) => git.run(cwd, args, inStore(opts)), out: (cwd, args, opts) => git.out(cwd, args, inStore(opts)) };
  try {
    await fillStore(git, dir, tmp, stored, oids, o.signal);
    return await fn(stored);
  } finally {
    removeStore(tmp);
  }
}

const NONE = '0';
const describeSide = (s: Side | null): string => (s === null ? NONE : `${s.mode} ${s.oid}`);

/**
 * `git diff --raw -z --no-abbrev` liệt kê đúng các thay đổi `changes` không, khi tách mỗi cặp đổi tên thành một xoá và một thêm.
 */
export function sameChanges(raw: string, changes: readonly TreeChange[]): boolean {
  const seen: string[] = [];
  const record = /:(\d{6}) (\d{6}) ([0-9a-f]+) ([0-9a-f]+) ([A-Z])\d*\0([^\0]+)\0/y;
  const line = (p: string, a: string, b: string): string => `${p}\0${a}\0${b}`;
  while (record.lastIndex < raw.length) {
    const [all, m1 = '', m2 = '', o1 = '', o2 = '', kind = '', first = ''] = record.exec(raw) ?? [];
    if (all === undefined) return false;
    const before = m1 === '000000' ? NONE : `${m1} ${o1}`;
    const after = m2 === '000000' ? NONE : `${m2} ${o2}`;
    if (kind !== 'R' && kind !== 'C') {
      seen.push(line(first, before, after));
      continue;
    }
    const end = raw.indexOf('\0', record.lastIndex);
    if (end < 0) return false;
    if (kind === 'R') seen.push(line(first, before, NONE));
    seen.push(line(raw.slice(record.lastIndex, end), NONE, after));
    record.lastIndex = end + 1;
  }
  const want = changes.map((c) => line(c.path, describeSide(c.before), describeSide(c.after)));
  return seen.sort().join('\n') === want.sort().join('\n');
}

/** Danh sách sha `git rev-list` in ra, đủ; git không đi hết được lịch sử → `RepoObjectError`. */
async function revList(git: GitClient, dir: string, args: readonly string[], signal?: AbortSignalLike): Promise<string[]> {
  const res = await listAll(git, dir, ['rev-list', ...args], { signal, okCodes: [0, 128] });
  if (res.exitCode !== 0) throw new RepoObjectError(dir, `không đọc được lịch sử commit (${res.stderr.trim()})`);
  return res.stdout.split('\n').filter((s) => s !== '');
}

/** Có đường đi theo commit cha từ `from` về `sha` không; git chỉ gợi ý các commit nằm giữa. */
async function isAncestor(git: GitClient, dir: string, sha: string, from: string, signal?: AbortSignalLike): Promise<boolean> {
  if (sha === from) return true;
  const between = await revList(git, dir, ['--ancestry-path', `${sha}..${from}`], signal);
  const commits = new Map((await provenCommits(git, dir, between)).map((c) => [c.sha, c.parents]));
  const seen = new Set<string>();
  for (const todo = [from]; todo.length > 0; ) {
    const at = todo.pop() as string;
    if (at === sha) return true;
    if (seen.has(at)) continue;
    seen.add(at);
    for (const p of commits.get(at) ?? []) todo.push(p);
  }
  return false;
}

/**
 * Các commit của `from..to`, cũ trước, kèm file mỗi commit đổi so với từng commit cha. Danh sách của git chỉ là gợi ý: phải đúng
 * bằng các commit đi được từ `to` theo cha ghi trong nội dung đã kiểm, và mọi cha nằm ngoài danh sách phải là tổ tiên của `from`.
 */
export async function provenHistory(git: GitClient, dir: string, from: string, to: string, signal?: AbortSignalLike): Promise<{ sha: string; files: string[] }[]> {
  const listed = await revList(git, dir, ['--reverse', `${from}..${to}`], signal);
  const commits = new Map((await provenCommits(git, dir, listed)).map((c) => [c.sha, c]));
  const reached = new Set<string>();
  const outside = new Set<string>();
  for (const todo = [to]; todo.length > 0; ) {
    const at = todo.pop() as string;
    const c = commits.get(at);
    if (!c) outside.add(at);
    else if (!reached.has(at)) {
      reached.add(at);
      for (const p of c.parents) todo.push(p);
    }
  }
  let whole = reached.size === commits.size && !commits.has(from);
  for (const sha of outside) whole = whole && (await isAncestor(git, dir, sha, from, signal));
  if (!whole) throw new RepoObjectError(dir, `lịch sử ${from.slice(0, 12)}..${to.slice(0, 12)} không khớp với nội dung các commit`);
  const parents = [...new Set([...commits.values()].flatMap((c) => c.parents))];
  const trees = new Map((await provenCommits(git, dir, parents)).map((c) => [c.sha, c.tree]));
  const pairs = [...commits.values()].flatMap((c) => (c.parents.length === 0 ? [null] : c.parents.map((p) => trees.get(p) ?? null)).map((before) => ({ sha: c.sha, before, after: c.tree })));
  const compared = await compareTrees(git, dir, pairs, signal);
  const files = new Map(listed.map((sha) => [sha, new Set<string>()]));
  pairs.forEach((p, i) => compared[i]?.changes.forEach((c) => files.get(p.sha)?.add(c.path)));
  return listed.map((sha) => ({ sha, files: [...(files.get(sha) ?? [])] }));
}
