// So hai cây và đọc lịch sử theo sha đã chốt, trên object đã kiểm mã băm (F08 R8, R11, INV-06; T-08-07). Danh sách thay đổi tính
// từ các tree đã kiểm (`proven-objects.ts`). Đổi tên, số dòng và patch vẫn do `git diff` tính để kết quả như trước, nhưng git
// chạy trên một repo tạm chỉ gồm object của diff này, được `index-pack` băm lại từ nội dung lúc nạp. Repo tạm có config riêng và
// không có thuộc tính nào: config, `.gitattributes` của repo hay của máy không đổi được cách đếm dòng và cách hiện patch.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AbortSignalLike } from '@aidev/contracts';
import { WorkspaceError, listAll, type GitClient } from './git.ts';
import { MAX_DEPTH, MAX_ENTRIES, RepoObjectError, TREE_MODE, provenCommits, treeEntries } from './proven-objects.ts';
import { hashedObjects, type Entry } from './tree-hash.ts';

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

/**
 * Đường dẫn dạng byte → chuỗi. Không phải UTF-8 thì ném: giải mã lỏng làm hai tên khác nhau thành một, và tên đã đổi không dùng để
 * hỏi lại git được.
 */
function utf8Path(bytes: string): string {
  const raw = Buffer.from(bytes, 'latin1');
  const text = raw.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(raw)) throw new WorkspaceError('git_failed', `Tên file không phải UTF-8, không so được: ${text.slice(0, 300)}. Đổi tên file rồi chạy lại.`);
  return text;
}

/** So từng cặp cây. Chỉ đọc thư mục có oid khác nhau; mọi cặp đi cùng lúc, mỗi tầng thư mục một lần đọc. */
export async function compareTrees(git: GitClient, root: string, pairs: readonly TreePair[], signal?: AbortSignalLike): Promise<ComparedTrees[]> {
  const out = pairs.map((): ComparedTrees => ({ changes: [], trees: new Set() }));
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
  for (const o of out) o.changes = o.changes.sort(byPath).map((c) => ({ ...c, path: utf8Path(c.path) }));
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

/** Tên repo tạm: tiền tố và 6 ký tự `mkdtemp` thêm vào. */
const STORE_PREFIX = 'aidev-diff-';
const STORE_NAME = /^aidev-diff-[A-Za-z0-9]{6}$/;

/** Xoá thư mục tạm; file pack để chỉ đọc, Windows không xoá được file chỉ đọc. */
function removeStore(tmp: string): void {
  for (const f of fs.readdirSync(tmp, { recursive: true, withFileTypes: true })) if (f.isFile()) fs.chmodSync(path.join(f.parentPath, f.name), 0o600);
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
}

/** Chạy `fn` với một thư mục tạm mới, xoá khi xong. Tên theo `STORE_NAME` để `sweepDiffStores` dọn được nếu engine dừng giữa chừng. */
export async function withScratchDir<T>(fn: (tmp: string) => Promise<T>): Promise<T> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), STORE_PREFIX));
  try {
    return await fn(tmp);
  } finally {
    removeStore(tmp);
  }
}

/** File lớn hơn mức này không so nội dung (git tốn bộ nhớ gấp nhiều lần cỡ file): coi như không đếm được dòng. */
export const DIFF_FILE_BYTES = 8 * 1024 * 1024;

/** Repo tạm đã nạp object của một diff. */
export interface DiffStore {
  /** Client git ghim vào repo tạm. */
  git: GitClient;
  /** Thư mục để chạy lệnh, trống. */
  dir: string;
  /** Cỡ của từng object đã nạp. */
  sizes: ReadonlyMap<string, number>;
}

/** Dựng repo tạm rỗng ở `tmp`, không chạy git. */
function openStore(git: GitClient, tmp: string, oidLength: number): Omit<DiffStore, 'sizes'> {
  const [gitDir, dir, empty] = ['repo', 'trống', 'config rỗng'].map((n) => path.join(tmp, n)) as [string, string, string];
  for (const d of [dir, path.join(gitDir, 'objects', 'pack'), path.join(gitDir, 'refs')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(empty, '');
  fs.writeFileSync(path.join(gitDir, 'HEAD'), 'ref: refs/heads/main\n');
  const format = oidLength === 64 ? '\trepositoryformatversion = 1\n[extensions]\n\tobjectformat = sha256\n' : '\trepositoryformatversion = 0\n';
  fs.writeFileSync(path.join(gitDir, 'config'), `[core]\n\tbigFileThreshold = ${DIFF_FILE_BYTES}\n${format}`);
  // Đứng sau tiền tố của `pinGit` nếu có: git lấy giá trị cuối.
  const pre = [`--git-dir=${gitDir}`, `--work-tree=${dir}`, '-c', `core.attributesFile=${empty}`];
  const env = { GIT_COMMON_DIR: gitDir, GIT_CONFIG_GLOBAL: empty, GIT_CONFIG_NOSYSTEM: '1', GIT_ATTR_NOSYSTEM: '1' };
  const run: GitClient['run'] = (cwd, args, opts) => git.run(cwd, [...pre, ...args], { ...opts, env: { ...opts?.env, ...env } });
  return { git: { run, out: async (cwd, args, opts) => (await run(cwd, args, opts)).stdout.trim() }, dir };
}

/**
 * Nạp `oids` vào repo tạm ở `tmp`, trả cỡ từng object: `pack-objects` chép từ kho của repo, `index-pack` lập chỉ mục theo mã băm tính từ chính nội dung
 * đã chép. Object thiếu, hay có nội dung khác (nên mang oid khác) → `RepoObjectError`.
 */
async function fillStore(git: GitClient, dir: string, tmp: string, stored: Omit<DiffStore, 'sizes'>, oids: readonly string[], signal?: AbortSignalLike): Promise<Map<string, number>> {
  const stdin = oids.map((oid) => `${oid}\n`).join('');
  const made = await git.run(dir, ['-c', 'pack.packSizeLimit=0', 'pack-objects', '-q', '--window=0', '--compression=1', path.join(tmp, 'in')], { signal, stdin, okCodes: [0, 128] });
  const name = made.stdout.trim();
  if (made.exitCode !== 0 || !/^[0-9a-f]+$/.test(name)) throw new RepoObjectError(dir, `không đọc được dữ liệu của hai commit cần so (${made.stderr.trim()})`);
  const pack = path.join(tmp, 'repo', 'objects', 'pack', `pack-${name}.pack`);
  fs.renameSync(path.join(tmp, `in-${name}.pack`), pack);
  const indexed = await stored.git.run(stored.dir, ['index-pack', '-o', pack.replace(/pack$/, 'idx'), pack], { signal, okCodes: [0, 128] });
  if (indexed.exitCode !== 0) throw new RepoObjectError(dir, `không đọc được dữ liệu của hai commit cần so (${indexed.stderr.trim()})`);
  const have = await listAll(stored.git, stored.dir, ['cat-file', '--batch-check=%(objectname) %(objectsize)', '--buffer'], { signal, stdin, okCodes: [0, 128] });
  const lines = have.stdout.split('\n');
  return new Map(oids.map((oid, i) => {
    const [found, size] = (lines[i] ?? '').split(' ');
    if (found !== oid || !/^\d+$/.test(size ?? '')) throw new RepoObjectError(dir, `nội dung của ${oid} không đúng mã băm`);
    return [oid, Number(size)];
  }));
}

/**
 * Chạy `fn` với repo tạm chỉ có object của `range`, đã kiểm mã băm: mọi tree khác nhau, và nội dung các file đổi mà `want`
 * nhận (mặc định tất cả).
 */
export async function withDiffStore<T>(git: GitClient, dir: string, range: ProvenRange, o: { signal?: AbortSignalLike | undefined; want?: (path: string) => boolean }, fn: (store: DiffStore) => Promise<T>): Promise<T> {
  const { changes, trees } = range.compared;
  const blobs = changes.filter((c) => o.want?.(c.path) ?? true).flatMap((c) => [c.before, c.after]).flatMap((s) => (s === null || s.mode === GITLINK ? [] : [s.oid]));
  const oids = [...new Set([range.from, range.to, ...trees, ...blobs])];
  return withScratchDir(async (tmp) => {
    const stored = openStore(git, tmp, range.from.length);
    return fn({ ...stored, sizes: await fillStore(git, dir, tmp, stored, oids, o.signal) });
  });
}

/**
 * Repo tạm cũ hơn mức này (theo mtime của thư mục) là của engine đã dừng giữa lúc đọc diff: một lần đọc chỉ kéo dài vài lệnh git,
 * mỗi lệnh có timeout vài phút.
 */
export const STALE_STORE_MS = 6 * 60 * 60 * 1000;

/**
 * Xoá các repo tạm cũ (`STALE_STORE_MS`) do engine dừng giữa chừng để lại trong `dir` (mặc định thư mục tạm của hệ điều hành).
 * Chỉ xoá thư mục thật (không theo symlink) đúng mẫu tên, và trên POSIX của chính người dùng này; repo tạm của engine khác đang
 * chạy luôn mới nên không bị đụng. Lỗi (thư mục vừa bị xoá, không có quyền) thì bỏ qua. Trả số thư mục đã xoá.
 */
export async function sweepDiffStores(now = Date.now(), dir = os.tmpdir()): Promise<number> {
  const names = await fs.promises.readdir(dir).catch(() => [] as string[]);
  let removed = 0;
  for (const name of names.filter((n) => STORE_NAME.test(n))) {
    const at = path.join(dir, name);
    try {
      const st = await fs.promises.lstat(at);
      if (!st.isDirectory() || (process.getuid !== undefined && st.uid !== process.getuid()) || now - st.mtimeMs < STALE_STORE_MS) continue;
      removeStore(at);
      removed++;
    } catch {
      // Engine khác vừa xoá, hay không có quyền: lần khởi động sau thử lại.
    }
  }
  return removed;
}

/** Tổng nội dung đọc mỗi lần khi đếm dòng, và tối đa cho cả diff. */
const COUNT_BATCH_BYTES = 32 * 1024 * 1024;
const COUNT_TOTAL_BYTES = 512 * 1024 * 1024;

/** Số dòng của một nội dung: mỗi `\n`, `\r\n` hay `\r` đơn là một dòng, cộng dòng cuối chưa kết thúc. */
function lineCount(body: string): number {
  return (body.match(/\r\n?|\n/g)?.length ?? 0) + (body === '' || /[\r\n]$/.test(body) ? 0 : 1);
}

/**
 * Nội dung (latin1, mỗi ký tự một byte) các blob đã nạp không quá `DIFF_FILE_BYTES`, đọc theo lô; quá `COUNT_TOTAL_BYTES` thì
 * bỏ phần sau. Blob vắng trong kết quả = không đọc.
 */
export async function* storedBlobs(store: DiffStore, oids: readonly string[], signal?: AbortSignalLike): AsyncGenerator<{ oid: string; body: string }> {
  const todo = [...new Set(oids)].filter((oid) => (store.sizes.get(oid) ?? Infinity) <= DIFF_FILE_BYTES);
  for (let total = 0; todo.length > 0 && total <= COUNT_TOTAL_BYTES; ) {
    let bytes = 0;
    const batch: string[] = [];
    while (todo.length > 0 && (batch.length === 0 || bytes + (store.sizes.get(todo[0] ?? '') ?? 0) <= COUNT_BATCH_BYTES)) {
      const oid = todo.shift() as string;
      bytes += store.sizes.get(oid) ?? 0;
      batch.push(oid);
    }
    total += bytes;
    const res = await store.git.run(store.dir, ['cat-file', '--batch', '--buffer'], { signal, stdin: batch.map((oid) => `${oid}\n`).join(''), stdoutEncoding: 'latin1', maxOutputBytes: bytes + batch.length * 100 });
    for (const { oid, type, body } of hashedObjects(res.stdout)) if (type === 'blob') yield { oid, body };
  }
}

/** Số dòng (`lineCount`) của các blob `storedBlobs` đọc được; blob vắng trong kết quả = không đếm. */
export async function countLines(store: DiffStore, oids: readonly string[], signal?: AbortSignalLike): Promise<Map<string, number>> {
  const lines = new Map<string, number>();
  for await (const { oid, body } of storedBlobs(store, oids, signal)) lines.set(oid, lineCount(body));
  return lines;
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

/** Có đường đi theo commit cha từ `from` về `sha` không, trên commit đã kiểm mã băm; git chỉ gợi ý các commit nằm giữa. */
export async function isAncestor(git: GitClient, dir: string, sha: string, from: string, signal?: AbortSignalLike): Promise<boolean> {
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
