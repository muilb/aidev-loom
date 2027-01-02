// T-08-04: đọc diff cho policy (F08 R8–R9) và `session.diff` (F03 R5): `diff --raw -z` (mode, rename, gitlink 160000) +
// numstat, nội dung file ở một commit, danh sách commit trong khoảng, patch theo file. Chỉ đọc, không khoá repo. Mọi commit,
// thư mục và nội dung file dùng ở đây đã kiểm mã băm từ sha được đưa (`proven-diff.ts`); không đọc được thì ném.
import type { AbortSignalLike } from '@aidev/contracts';
import { type GitClient, GitCommandError, WorkspaceError, isFullSha } from './git.ts';
import { readFileAt } from './config-read.ts';
import { type DiffStore, type ProvenRange, type TreeChange, DIFF_FILE_BYTES, compareCommits, countLines, isAncestor, provenHistory, sameChanges, stopIfAborted, storedBlobs, withDiffStore } from './proven-diff.ts';
import { looksTextual } from './text-like.ts';
import { RepoObjectError } from './proven-objects.ts';

export type DiffStatus = 'A' | 'M' | 'D' | 'R' | 'C' | 'T';

/** Một file của diff `from..to`. Cùng hình với `PolicyDiffEntry` của contracts (chưa gồm nội dung). */
export interface RawDiffEntry {
  status: DiffStatus;
  /** Đường dẫn sau (với D: đường dẫn đã xoá), `/`, tương đối gốc repo. */
  path: string;
  /** Đường dẫn trước với R / C; `null` với loại khác. */
  oldPath: string | null;
  /** Mode 6 chữ số; `000000` khi chưa có / đã xoá; `160000` = gitlink. */
  oldMode: string;
  newMode: string;
  /** Numstat; `null` = nhị phân. */
  added: number | null;
  deleted: number | null;
  /**
   * Chỉ có khi `added` / `deleted` null: số dòng của nội dung trước cộng sau (0 khi nội dung không đổi); null = file quá lớn, không
   * đếm được.
   */
  lines?: number | null;
}

export interface DiffReadOptions {
  signal?: AbortSignalLike;
}

export interface CommitRange {
  from: string;
  to: string;
}

/** File cần patch; `hide` luôn thắng `show`. Đường dẫn so nguyên văn. */
export interface PatchPaths {
  show: readonly string[];
  hide: readonly string[];
}

/** Tên file không phải ASCII để nguyên trong patch. */
const QUOTE_OFF = ['-c', 'core.quotePath=false'];

/** Tuỳ chọn cố định: phát hiện đổi tên, không diff ngoài / textconv / màu (không chạy lệnh do repo cấu hình). */
const DIFF_FLAGS = ['-M', '--no-ext-diff', '--no-textconv', '--no-color', '--ignore-submodules=none'];

function assertSha(...shas: string[]): void {
  for (const s of shas) if (!isFullSha(s)) throw new Error(`Không phải sha đầy đủ: ${s}`);
}

/** Phân tích `git diff --raw -z`: `:old new oldSha newSha S[score]\0path\0[path2\0]`. */
export function parseRaw(out: string): Omit<RawDiffEntry, 'added' | 'deleted'>[] {
  const parts = out.split('\0');
  const res: Omit<RawDiffEntry, 'added' | 'deleted'>[] = [];
  for (let i = 0; i < parts.length; i++) {
    const head = parts[i] ?? '';
    if (!head.startsWith(':')) continue;
    const [oldMode = '', newMode = '', , , code = ''] = head.slice(1).split(' ');
    const status = code.charAt(0) as DiffStatus;
    if (status === 'R' || status === 'C') {
      res.push({ status, oldPath: parts[i + 1] ?? '', path: parts[i + 2] ?? '', oldMode, newMode });
      i += 2;
    } else {
      res.push({ status, oldPath: null, path: parts[i + 1] ?? '', oldMode, newMode });
      i += 1;
    }
  }
  return res;
}

/** Phân tích `git diff --numstat -z`: `a\td\tpath\0` hoặc `a\td\t\0old\0new\0` (đổi tên); nhị phân `-\t-`. */
export function parseNumstat(out: string): { path: string; added: number | null; deleted: number | null }[] {
  const parts = out.split('\0');
  const res: { path: string; added: number | null; deleted: number | null }[] = [];
  for (let i = 0; i < parts.length; i++) {
    const m = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(parts[i] ?? '');
    if (!m) continue;
    const num = (s: string | undefined): number | null => (s === undefined || s === '-' ? null : Number(s));
    let p = m[3] ?? '';
    if (p === '') {
      p = parts[i + 2] ?? '';
      i += 2;
    }
    res.push({ path: p, added: num(m[1]), deleted: num(m[2]) });
  }
  return res;
}

/**
 * stdout đầy đủ của lệnh liệt kê (diff, rev-list, diff-tree). Runner chỉ giữ phần cuối khi quá trần đầu ra: dùng phần đó thì
 * mất phần đầu danh sách mà không ai biết, nên ném `git_failed` (bước `policy` fail thay vì coi là sạch).
 */
async function fullOut(git: GitClient, dir: string, args: readonly string[], o: DiffReadOptions): Promise<string> {
  const res = await git.run(dir, args, o);
  if (res.truncated) throw new WorkspaceError('git_failed', `git ${args.slice(0, 2).join(' ')}: output quá trần, danh sách file không đầy đủ`);
  return res.stdout;
}

/** Điền `lines` cho các dòng git không đếm (`binary`). */
async function addBinaryLines(store: DiffStore, changes: readonly TreeChange[], binary: readonly RawDiffEntry[], signal: AbortSignalLike | undefined): Promise<void> {
  const at = new Map(changes.map((c) => [c.path, c]));
  const sides = binary.map((e) => [e.status === 'A' ? undefined : at.get(e.oldPath ?? e.path)?.before?.oid, e.status === 'D' ? undefined : at.get(e.path)?.after?.oid] as const);
  const counted = await countLines(store, sides.flat().filter((oid) => oid !== undefined), signal);
  const linesOf = (oid: string | undefined): number | null => (oid === undefined ? 0 : (counted.get(oid) ?? null));
  binary.forEach((e, i) => {
    const [a, b] = sides[i] ?? [];
    const [x, y] = [linesOf(a), linesOf(b)];
    e.lines = a === b ? 0 : x === null || y === null ? null : x + y;
  });
}

const listedOther = (dir: string, { from, to }: CommitRange): RepoObjectError => new RepoObjectError(dir, `git liệt kê khác với nội dung hai commit ${from.slice(0, 12)}, ${to.slice(0, 12)}`);

/** Danh sách file của diff, đọc trong repo tạm đã nạp mọi object của `proven`. */
async function entriesIn(store: DiffStore, dir: string, range: CommitRange, proven: ProvenRange, o: DiffReadOptions): Promise<RawDiffEntry[]> {
  const { changes } = proven.compared;
  const diff = async (mode: string[]): Promise<string> => fullOut(store.git, store.dir, ['diff', ...mode, '-z', ...DIFF_FLAGS, proven.from, proven.to, '--'], o);
  const list = await diff(['--raw', '--no-abbrev']);
  if (!sameChanges(list, changes)) throw listedOther(dir, range);
  const byPath = new Map(parseNumstat(await diff(['--numstat'])).map((n) => [n.path, n]));
  const entries: RawDiffEntry[] = parseRaw(list).map((r) => ({ ...r, added: byPath.get(r.path)?.added ?? null, deleted: byPath.get(r.path)?.deleted ?? null }));
  const binary = entries.filter((e) => e.added === null || e.deleted === null);
  if (binary.length > 0) await addBinaryLines(store, changes, binary, o.signal);
  return entries;
}

/** Diff `from..to` (sha đầy đủ) với mode, đổi tên, gitlink và numstat. Danh sách quá trần đầu ra → ném. */
export async function readDiff(git: GitClient, dir: string, from: string, to: string, o: DiffReadOptions = {}): Promise<RawDiffEntry[]> {
  return withRangeDiff(git, dir, { from, to }, o, ({ entries }) => Promise.resolve(entries));
}

/** Danh sách file và patch của cùng một diff. */
export interface RangeDiff {
  entries: RawDiffEntry[];
  /**
   * Patch của các file `paths`, không so lại hai commit và không nạp lại object; chỉ gọi được khi `fn` còn chạy. Đường dẫn so nguyên
   * văn (tên file có `*` hay `[` không khớp file khác). `null` khi git trả quá trần đầu ra (phần đầu đã mất).
   */
  patch(paths: PatchPaths): Promise<string | null>;
}

/** Đọc danh sách file rồi, nếu cần, patch của `from..to` trong một repo tạm (T-08-38). */
export async function withRangeDiff<T>(git: GitClient, dir: string, range: CommitRange, o: DiffReadOptions, fn: (diff: RangeDiff) => Promise<T>): Promise<T> {
  assertSha(range.from, range.to);
  const proven = await compareCommits(git, dir, range.from, range.to, o.signal);
  if (proven.compared.changes.length === 0) return fn({ entries: [], patch: () => Promise.resolve('') });
  return withDiffStore(git, dir, proven, o, async (store) => fn({
    entries: await entriesIn(store, dir, range, proven, o),
    async patch(paths) {
      const wanted = wantedOf(proven, paths);
      return wanted.length === 0 ? '' : (await patchIn(store, dir, { range, proven, wanted, paths }, QUOTE_OFF, o)).text;
    },
  }));
}

/** Nội dung `path` ở commit `sha`; `null` khi không có file đó, là gitlink / thư mục, hoặc lớn hơn `maxBytes`; kho thiếu hay hỏng object → ném. */
export async function showFile(git: GitClient, dir: string, sha: string, path: string, maxBytes = 1024 * 1024, o: DiffReadOptions = {}): Promise<string | null> {
  assertSha(sha);
  stopIfAborted(o.signal);
  const f = await readFileAt(git, dir, sha, path, maxBytes);
  return f && 'text' in f ? f.text : null;
}

/** Commit trong `from..to` (cũ trước), mỗi commit kèm file nó chạm (để kiểm ngoại lệ memory, Q-F08-2). Danh sách quá trần → ném. */
export async function commitsBetween(git: GitClient, dir: string, from: string, to: string, o: DiffReadOptions = {}): Promise<{ sha: string; files: string[] }[]> {
  assertSha(from, to);
  return provenHistory(git, dir, from, to, o.signal);
}

/**
 * stdout của lệnh có thể quá trần đầu ra; `null` = quá trần (runner chỉ giữ phần cuối nên không dùng được). Có hai đường tới
 * cùng kết quả, tuỳ tốc độ máy: git tự thoát trước nhịp theo dõi → `truncated`; chạy lâu hơn → runner kill, `git.run` ném
 * `output_limit`. Lỗi khác (timeout, huỷ, exit ≠ 0) vẫn ném.
 */
async function outOrTooBig(git: GitClient, dir: string, args: readonly string[], o: DiffReadOptions): Promise<string | null> {
  try {
    const res = await git.run(dir, args, o);
    return res.truncated ? null : res.stdout;
  } catch (err) {
    if (err instanceof GitCommandError && err.result.outcome === 'output_limit') return null;
    throw err;
  }
}

/** `path` hay một thư mục cha của nó có trong `names`. */
function covers(names: ReadonlySet<string>, path: string): boolean {
  for (let at = path; at !== ''; at = at.slice(0, Math.max(0, at.lastIndexOf('/')))) if (names.has(at)) return true;
  return false;
}

/**
 * Patch có đủ mọi file git liệt kê không: mỗi cặp một khối `diff --git`, đổi loại (file ↔ symlink ↔ gitlink) thành hai khối.
 * Dòng nội dung luôn có tiền tố (` `, `+`, `-`, `\`) nên không bắt đầu bằng `diff --git`; chỉ tính đầu dòng sau `\n`.
 */
function patchCovers(text: string, listed: string): boolean {
  const pairs = parseRaw(listed);
  const blocks = text.match(/(?<![^\n])diff --git /g)?.length ?? 0;
  return blocks >= pairs.length + pairs.filter((p) => p.status === 'T').length;
}

/** Patch chỉ có dòng "Binary files … differ", không có nội dung. */
const binaryOnly = (text: string): boolean => /^Binary files .* differ$/m.test(text) && !/^@@ /m.test(text);

/** Có file đổi nào (một phía là đủ) nên hiện như văn bản không (`looksTextual`). */
async function anyTextual(store: DiffStore, wanted: readonly TreeChange[], signal: AbortSignalLike | undefined): Promise<boolean> {
  const paths = new Map(wanted.flatMap((c) => [c.before, c.after].flatMap((s) => (s === null ? [] : [[s.oid, c.path] as const]))));
  for await (const { oid, body } of storedBlobs(store, [...paths.keys()], signal)) if (looksTextual(paths.get(oid) ?? '', body)) return true;
  return false;
}

const wantedOf = (proven: ProvenRange, { show, hide }: PatchPaths): TreeChange[] => {
  const [shown, hidden] = [new Set(show), new Set(hide)];
  return proven.compared.changes.filter((c) => covers(shown, c.path) && !covers(hidden, c.path));
};

/**
 * `git diff -p` của các file `show` trừ `hide`, trong repo tạm đã nạp object của `wanted`. `big`: có file quá lớn nên chỉ có dòng "Binary files".
 * Git coi là nhị phân mà nội dung nên hiện như văn bản → chạy lại với `--text`, byte NUL hiện thành `␀`.
 * Git liệt kê khác các file đổi đã kiểm, hay patch thiếu file → ném.
 */
async function patchIn(
  store: DiffStore, dir: string, at: { range: CommitRange; proven: ProvenRange; wanted: readonly TreeChange[]; paths: PatchPaths }, config: readonly string[], o: DiffReadOptions,
): Promise<{ text: string | null; big: boolean }> {
  const { proven, wanted, paths } = at;
  const specs = [...paths.show.map((p) => `:(top,literal)${p}`), ...paths.hide.map((p) => `:(top,exclude,literal)${p}`)];
  const args = [...DIFF_FLAGS, '--submodule=short', proven.from, proven.to, '--', ...specs];
  // Danh sách quá trần thì patch còn dài hơn: như patch quá trần.
  const listed = await outOrTooBig(store.git, store.dir, ['diff', '--raw', '-z', '--no-abbrev', ...args], o);
  if (listed === null) return { text: null, big: false };
  if (!sameChanges(listed, wanted)) throw listedOther(dir, at.range);
  const patch = async (mode: string[]) => outOrTooBig(store.git, store.dir, [...config, 'diff', '-p', ...mode, ...args], o);
  const big = wanted.some((c) => [c.before, c.after].some((s) => s !== null && (store.sizes.get(s.oid) ?? 0) > DIFF_FILE_BYTES));
  let text = await patch([]);
  if (!big && text !== null && binaryOnly(text) && (await anyTextual(store, wanted, o.signal))) text = (await patch(['--text']))?.replaceAll('\0', '\u2400') ?? null;
  if (text !== null && !patchCovers(text, listed)) throw new WorkspaceError('git_failed', `git không trả đủ patch của file đã đổi: ${wanted.slice(0, 5).map((c) => c.path).join(', ')}`);
  return { text, big };
}

export interface FilePatch {
  patch: string;
  truncated: boolean;
  binary: boolean;
}

/**
 * Unified diff của một file trong `from..to` (dùng chung cho `session.diff`), cắt ở `maxBytes`. File đổi tên: truyền cả
 * `oldPath` để git vẫn thấy cặp đổi tên. File quá lớn, hay quá trần đầu ra của git (phần đầu đã mất) → `patch` rỗng, `truncated`.
 */
export async function filePatch(
  git: GitClient,
  dir: string,
  range: { from: string; to: string },
  file: { path: string; oldPath?: string | null },
  maxBytes: number,
  o: DiffReadOptions = {},
): Promise<FilePatch> {
  assertSha(range.from, range.to);
  const paths: PatchPaths = { show: file.oldPath ? [file.oldPath, file.path] : [file.path], hide: [] };
  const proven = await compareCommits(git, dir, range.from, range.to, o.signal);
  const wanted = wantedOf(proven, paths);
  if (wanted.length === 0) return { patch: '', truncated: false, binary: false };
  const names = new Set(wanted.map((c) => c.path));
  const { text, big } = await withDiffStore(git, dir, proven, { ...o, want: (p) => names.has(p) }, (store) => patchIn(store, dir, { range, proven, wanted, paths }, [], o));
  if (text === null) return { patch: '', truncated: true, binary: false };
  if (binaryOnly(text)) return { patch: '', truncated: big, binary: !big };
  const buf = Buffer.from(text, 'utf8');
  if (buf.length <= maxBytes) return { patch: text, truncated: false, binary: false };
  return { patch: buf.subarray(0, maxBytes).toString('utf8').replace(/\uFFFD+$/, ''), truncated: true, binary: false };
}

/** Commit `ancestor` có nằm trong lịch sử của `sha` (kể cả chính nó) không, theo commit cha đã kiểm mã băm. */
export async function isAncestorOf(git: GitClient, dir: string, ancestor: string, sha: string, o: DiffReadOptions = {}): Promise<boolean> {
  assertSha(ancestor, sha);
  return isAncestor(git, dir, ancestor, sha, o.signal);
}
