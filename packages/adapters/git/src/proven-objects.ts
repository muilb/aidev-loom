// Đọc object của kho git theo sha đã chốt (02 §3.9, INV-21; T-10-08). Git không băm lại object khi đọc, nên ở đây mỗi object
// được băm đúng trên byte vừa nhận (`tree-hash.ts`), và chỉ đi theo oid ghi trong object đã kiểm: commit → cây gốc → từng
// thư mục → blob. Object thiếu, hỏng hay sai loại → `RepoObjectError`, không bao giờ thành "không có file". Object đã kiểm
// được nhớ theo oid: nội dung của một oid không đổi.
import { GitCommandError, WorkspaceError, assertFullSha, type GitClient, type GitRunOptions } from './git.ts';
import { decodeUtf8, hashedObjects, parseTree, treeOf, type Entry, type ObjectType } from './tree-hash.ts';

/** Kho git thiếu hay hỏng object cần đọc; thông báo kèm cách kiểm và cách sửa cho dev. */
export class RepoObjectError extends WorkspaceError {
  constructor(root: string, what: string) {
    super(
      'git_failed',
      `Kho git ở ${root} thiếu hoặc hỏng dữ liệu: ${what.slice(0, 500)}. Chạy "git fsck --full" trong repo để kiểm; fetch lại, ` +
        'hoặc clone lại repo nếu fetch không sửa được, rồi thử lại.',
    );
    this.name = 'RepoObjectError';
  }
}

/** `body`: nội dung thô của commit. */
type Proven = { type: 'commit'; tree: string; body: string } | { type: 'tree'; entries: readonly Entry[] } | { type: 'blob'; data: string };

/** Trần bộ nhớ của object đã kiểm (ước lượng), và số blob lớn đã kiểm cỡ. */
const CACHE_BYTES = 32 * 1024 * 1024;
const CACHE_SIZES = 10_000;
/** Mục đã tách của một tree chiếm khoảng chừng này lần nội dung thô. */
const ENTRY_COST = 6;
/** Trần output khi đọc commit và tree: lớn hơn thì lỗi, không dùng phần đọc được. */
const TREE_BYTES = 256 * 1024 * 1024;
/** Trần số mục và độ sâu khi liệt kê đệ quy: cùng một tree có thể lặp lại ở nhiều chỗ. */
export const MAX_ENTRIES = 200_000;
export const MAX_DEPTH = 512;

interface Loaded {
  objects: Map<string, Proven>;
  /** Vì sao không có `oid` trong `objects`. */
  why: (oid: string) => string;
}

interface Store {
  objects: Map<string, { value: Proven; cost: number }>;
  bytes: number;
  /** Cỡ của blob lớn mà git đã băm lại. */
  sizes: Map<string, number>;
  loading: Map<string, Promise<Loaded>>;
}

const stores = new WeakMap<GitClient, Store>();

function storeOf(git: GitClient): Store {
  const store = stores.get(git) ?? { objects: new Map(), bytes: 0, sizes: new Map(), loading: new Map() };
  stores.set(git, store);
  return store;
}

function remember(store: Store, oid: string, value: Proven, length: number): void {
  const cost = 200 + length * (value.type === 'tree' ? ENTRY_COST : 1);
  if (cost > CACHE_BYTES / 2 || store.objects.has(oid)) return;
  store.objects.set(oid, { value, cost });
  store.bytes += cost;
  for (const [old, { cost: freed }] of store.objects) {
    if (store.bytes <= CACHE_BYTES) break;
    store.objects.delete(old);
    store.bytes -= freed;
  }
}

function cached(store: Store, oid: string): Proven | undefined {
  const hit = store.objects.get(oid);
  if (!hit) return undefined;
  store.objects.delete(oid);
  store.objects.set(oid, hit);
  return hit.value;
}

/** Nội dung đúng mã băm mà không đọc được theo loại của nó → null (không lệnh git thường nào tạo ra). */
function interpret(type: ObjectType, body: string, oidLength: number): Proven | null {
  if (type === 'blob') return { type, data: body };
  if (type === 'commit') {
    const tree = treeOf(body, oidLength);
    return tree === null ? null : { type, tree, body };
  }
  const entries = parseTree(body, oidLength);
  if (entries === null || entries.some((e) => e.name.includes('/'))) return null;
  // Hai mục cùng tên: đọc theo tên và liệt kê có thể ra hai file khác nhau.
  return new Set(entries.map((e) => e.name)).size === entries.length ? { type, entries } : null;
}

/** `git cat-file` đọc yêu cầu từ stdin; object không đọc được làm git báo thiếu, hay dừng với mã 128. */
async function catFile(git: GitClient, root: string, mode: '--batch' | '--batch-check', names: readonly string[], opts: GitRunOptions) {
  try {
    return await git.run(root, ['cat-file', mode, '--buffer'], { ...opts, stdin: names.map((n) => `${n}\n`).join(''), stdoutEncoding: 'latin1', okCodes: [0, 128] });
  } catch (err) {
    // Git in nhiều hơn trần (object dài hơn cỡ đã khai): runner dừng git, hoặc git kịp thoát với đầu ra bị cắt. Cả hai như nhau.
    if (err instanceof GitCommandError && err.result.outcome === 'output_limit') return { ...err.result, truncated: true };
    throw err;
  }
}

async function load(git: GitClient, root: string, names: readonly string[], maxOutputBytes: number): Promise<Loaded> {
  const res = await catFile(git, root, '--batch', names, { maxOutputBytes });
  const objects = new Map<string, Proven>();
  // Runner chỉ giữ phần cuối khi quá trần: không biết phần đó bắt đầu ở đâu.
  if (res.truncated) return { objects, why: () => 'dữ liệu dài hơn cỡ đã khai' };
  const store = storeOf(git);
  const invalid = new Set<string>();
  for (const { oid, type, body } of hashedObjects(res.stdout)) {
    const value = interpret(type, body, oid.length);
    if (value === null) {
      invalid.add(oid);
      continue;
    }
    objects.set(oid, value);
    remember(store, oid, value, body.length);
  }
  const said = decodeUtf8(res.stderr).trim();
  const absent = (oid: string): boolean => res.stdout.includes(`${oid} missing\n`);
  return { objects, why: (oid) => (invalid.has(oid) ? 'nội dung không hợp lệ' : said || (absent(oid) ? 'không có trong kho' : 'nội dung không đúng mã băm')) };
}

const lost = (root: string, type: ObjectType, oid: string, why: string): RepoObjectError =>
  new RepoObjectError(root, `không đọc được ${type} ${oid}${why === '' ? '' : ` (${why})`}`);

/**
 * Các object `oids` đã kiểm mã băm, cùng thứ tự. `also`: yêu cầu đọc kèm trong cùng process, chỉ để nhớ sẵn. Hai lời gọi
 * cùng lúc cần một object thì đọc một lần. Lỗi không được nhớ: lần sau đọc lại.
 */
async function objects<T extends ObjectType>(
  git: GitClient, root: string, type: T, oids: readonly string[], maxOutputBytes: number, also: readonly string[] = [],
): Promise<Extract<Proven, { type: T }>[]> {
  const store = storeOf(git);
  const got = new Map<string, Proven>();
  const waits = new Map<string, Promise<Loaded>>();
  const need: string[] = [];
  const key = (oid: string): string => `${root}\0${oid}`;
  for (const oid of new Set(oids)) {
    const hit = cached(store, oid);
    const busy = store.loading.get(key(oid));
    if (hit) got.set(oid, hit);
    else if (busy) waits.set(oid, busy);
    else need.push(oid);
  }
  if (need.length > 0) {
    const loading = load(git, root, [...need, ...also], maxOutputBytes).finally(() => need.forEach((oid) => store.loading.delete(key(oid))));
    for (const oid of need) {
      store.loading.set(key(oid), loading);
      waits.set(oid, loading);
    }
  }
  const whys = new Map<string, string>();
  const done = await Promise.all([...waits].map(async ([oid, wait]) => [oid, await wait] as const));
  for (const [oid, { objects: found, why }] of done) {
    const value = found.get(oid);
    if (value) got.set(oid, value);
    else whys.set(oid, why(oid));
  }
  return oids.map((oid) => {
    const value = got.get(oid);
    if (value?.type !== type) throw lost(root, type, oid, value ? `là ${value.type}` : (whys.get(oid) ?? ''));
    return value as Extract<Proven, { type: T }>;
  });
}

/** Mục (tên dạng byte latin1, mode chuẩn hoá) của các tree `oids`, cùng thứ tự; đọc một lần cho cả danh sách. */
export async function treeEntries(git: GitClient, root: string, oids: readonly string[]): Promise<(readonly Entry[])[]> {
  return (await objects(git, root, 'tree', oids, TREE_BYTES)).map((t) => t.entries);
}

/** Đường dẫn dạng byte (latin1) như trong tree; chuỗi không ghi được thành UTF-8 → null. */
function pathBytes(path: string): string | null {
  const bytes = Buffer.from(path, 'utf8');
  return bytes.toString('utf8') === path ? bytes.toString('latin1') : null;
}

export const TREE_MODE = '040000';
/** File thường, kể cả có quyền chạy; symlink, submodule và thư mục thì không. Mọi chỗ đọc file ở một commit dùng hàm này. */
export const isRegular = (e: { mode: string }): boolean => e.mode.startsWith('100');

/** Commit `sha`: oid cây gốc và nội dung thô (latin1). */
export async function provenCommit(git: GitClient, root: string, sha: string): Promise<{ tree: string; body: string }> {
  assertFullSha(sha);
  const [commit] = await objects(git, root, 'commit', [sha], TREE_BYTES, [`${sha}^{tree}`]);
  if (commit === undefined) throw lost(root, 'commit', sha, '');
  return commit;
}

/** Nhiều commit cùng lúc, cùng thứ tự với `shas`: oid cây gốc và các commit cha ghi trong nội dung. */
export async function provenCommits(git: GitClient, root: string, shas: readonly string[]): Promise<{ sha: string; tree: string; parents: string[] }[]> {
  shas.forEach((sha) => assertFullSha(sha));
  return (await objects(git, root, 'commit', shas, TREE_BYTES)).map(({ tree, body }, i) => ({
    sha: shas[i] ?? '', tree, parents: [...(/^tree .+\n((?:parent .+\n)*)/.exec(body)?.[1] ?? '').matchAll(/^parent ([0-9a-f]+)$/gm)].map((m) => m[1] ?? ''),
  }));
}

/** Mục `path` (từ gốc repo, dấu `/`, khớp nguyên văn) ở commit `sha`; commit không có đường dẫn đó → null. */
export async function entryAt(git: GitClient, root: string, sha: string, path: string): Promise<Entry | null> {
  let at: Entry | undefined = { mode: TREE_MODE, name: '', oid: (await provenCommit(git, root, sha)).tree };
  for (const name of pathBytes(path)?.split('/') ?? ['']) {
    if (at.mode !== TREE_MODE) return null;
    const [entries = []] = await treeEntries(git, root, [at.oid]);
    at = entries.find((e) => e.name === name);
    if (at === undefined) return null;
  }
  return at;
}

export interface FileEntry {
  /** Đường dẫn từ gốc repo, dấu `/`. */
  path: string;
  mode: string;
  oid: string;
}

/** Mục trực tiếp của thư mục `dir` có oid `oid`. */
export async function childrenOf(git: GitClient, root: string, dir: string, oid: string): Promise<FileEntry[]> {
  const [entries = []] = await treeEntries(git, root, [oid]);
  return entries.map((e) => ({ path: `${dir}/${decodeUtf8(e.name)}`, mode: e.mode, oid: e.oid }));
}

/** Mọi mục không phải thư mục ở `top` hay dưới nó, thứ tự như `git ls-tree -r`, tối đa `max` mục (thêm nữa thì bỏ). */
export async function filesUnder(git: GitClient, root: string, top: FileEntry, max = Number.POSITIVE_INFINITY): Promise<FileEntry[]> {
  const trees = new Map<string, readonly Entry[]>();
  for (let level = top.mode === TREE_MODE ? [top.oid] : [], depth = 0; level.length > 0; depth++) {
    if (depth > MAX_DEPTH) throw new WorkspaceError('git_failed', `${top.path}: thư mục lồng quá sâu`);
    const read = await treeEntries(git, root, level);
    level.forEach((oid, i) => trees.set(oid, read[i] ?? []));
    level = [...new Set(read.flat().flatMap((e) => (e.mode === TREE_MODE && !trees.has(e.oid) ? [e.oid] : [])))];
  }
  const out: FileEntry[] = [];
  let seen = 0;
  const walk = (at: FileEntry): void => {
    if (out.length >= max) return;
    if (++seen > MAX_ENTRIES) throw new WorkspaceError('git_failed', `${top.path}: danh sách file quá dài`);
    if (at.mode !== TREE_MODE) out.push(at);
    else for (const e of trees.get(at.oid) ?? []) walk({ path: `${at.path}/${decodeUtf8(e.name)}`, mode: e.mode, oid: e.oid });
  };
  walk(top);
  return out;
}

/** Cỡ các blob theo lời git, cùng thứ tự. `rehash`: git băm lại cả blob trước khi trả cỡ, không gửi nội dung. */
async function askSizes(git: GitClient, root: string, oids: readonly string[], rehash: boolean): Promise<number[]> {
  const res = await catFile(git, root, '--batch-check', oids.map((oid) => (rehash ? `${oid}^{blob}` : oid)), { maxOutputBytes: TREE_BYTES });
  const lines = res.truncated ? [] : res.stdout.split('\n');
  return oids.map((oid, i) => {
    const [, found, type, size] = /^([0-9a-f]+) (\w+) (\d+)$/.exec(lines[i] ?? '') ?? [];
    if (found !== oid || type !== 'blob') {
      const why = type !== undefined ? `là ${type}` : rehash ? 'nội dung không đúng mã băm' : 'không có trong kho';
      throw lost(root, 'blob', oid, decodeUtf8(res.stderr).trim() || why);
    }
    return Number(size);
  });
}

/**
 * Cỡ các blob, cùng thứ tự, để áp trần trước khi đọc. Cỡ này mới là lời git khai: đọc nội dung (`readBlobs`) thì được kiểm,
 * còn blob bị bỏ vì quá lớn thì phải qua `proveSizes`.
 */
export async function blobSizes(git: GitClient, root: string, oids: readonly string[]): Promise<number[]> {
  const store = storeOf(git);
  const known = new Map<string, number>();
  for (const oid of new Set(oids)) {
    const hit = cached(store, oid);
    const size = hit?.type === 'blob' ? hit.data.length : store.sizes.get(oid);
    if (size !== undefined) known.set(oid, size);
  }
  const need = [...new Set(oids)].filter((oid) => !known.has(oid));
  const sizes = need.length > 0 ? await askSizes(git, root, need, false) : [];
  need.forEach((oid, i) => known.set(oid, sizes[i] ?? 0));
  return oids.map((oid) => known.get(oid) ?? 0);
}

/** Kiểm rằng các blob không đọc vì quá lớn đúng là lớn như vậy; sai → `RepoObjectError`. */
export async function proveSizes(git: GitClient, root: string, blobs: readonly { oid: string; bytes: number }[]): Promise<void> {
  const store = storeOf(git);
  const need = blobs.filter((b) => store.objects.get(b.oid)?.value.type !== 'blob' && store.sizes.get(b.oid) !== b.bytes);
  if (need.length === 0) return;
  const real = await askSizes(git, root, need.map((b) => b.oid), true);
  need.forEach((b, i) => {
    if (real[i] !== b.bytes) throw lost(root, 'blob', b.oid, 'cỡ khác lần đọc trước');
    store.sizes.set(b.oid, b.bytes);
  });
  for (const old of [...store.sizes.keys()].slice(0, -CACHE_SIZES)) store.sizes.delete(old);
}

/** Nội dung các blob (latin1, mỗi ký tự một byte), cùng thứ tự; `bytes` = tổng cỡ từ `blobSizes`, là trần của lần đọc. */
export async function readBlobs(git: GitClient, root: string, oids: readonly string[], bytes: number): Promise<string[]> {
  // Mỗi blob kèm một dòng đầu (oid, loại, độ dài) và một `\n`.
  return (await objects(git, root, 'blob', oids, bytes + oids.length * 100)).map((b) => b.data);
}
