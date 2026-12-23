// T-08-04: đọc diff cho policy (F08 R8–R9) và `session.diff` (F03 R5): `diff --raw -z` (mode, rename, gitlink 160000) +
// numstat, nội dung file ở một commit, danh sách commit trong khoảng, patch theo file. Chỉ đọc, không khoá repo. Mọi commit,
// thư mục và nội dung file dùng ở đây đã kiểm mã băm từ sha được đưa (`proven-diff.ts`); không đọc được thì ném.
import type { AbortSignalLike } from '@aidev/contracts';
import { type GitClient, GitCommandError, WorkspaceError, isFullSha } from './git.ts';
import { readFileAt } from './config-read.ts';
import { type ProvenRange, compareCommits, provenHistory, sameChanges, stopIfAborted, withDiffStore } from './proven-diff.ts';
import { RepoObjectError } from './proven-objects.ts';

export type DiffStatus = 'A' | 'M' | 'D' | 'R' | 'C' | 'T';

/** Một file của diff `from..to`. Cùng hình với `PolicyDiffEntry` của `steps/policy` (chưa gồm nội dung). */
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
}

export interface DiffReadOptions {
  signal?: AbortSignalLike;
}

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

/** Diff `from..to` (sha đầy đủ) với mode, đổi tên, gitlink và numstat. Danh sách quá trần đầu ra → ném. */
export async function readDiff(git: GitClient, dir: string, from: string, to: string, o: DiffReadOptions = {}): Promise<RawDiffEntry[]> {
  assertSha(from, to);
  const range = await compareCommits(git, dir, from, to, o.signal);
  if (range.compared.changes.length === 0) return [];
  const [list, nums] = await withDiffStore(git, dir, range, o, async (stored) => [
    await fullOut(stored, dir, ['diff', '--raw', '-z', '--no-abbrev', ...DIFF_FLAGS, range.from, range.to, '--'], o),
    parseNumstat(await fullOut(stored, dir, ['diff', '--numstat', '-z', ...DIFF_FLAGS, range.from, range.to, '--'], o)),
  ] as const);
  if (!sameChanges(list, range.compared.changes)) throw new RepoObjectError(dir, `git liệt kê khác với nội dung hai commit ${from.slice(0, 12)}, ${to.slice(0, 12)}`);
  const raw = parseRaw(list);
  const byPath = new Map(nums.map((n) => [n.path, n]));
  return raw.map((r) => {
    const n = byPath.get(r.path);
    return { ...r, added: n?.added ?? null, deleted: n?.deleted ?? null };
  });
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

/** `git diff -p` giới hạn ở `specs`, trên kho tạm có nội dung các file `show` (và file nằm dưới chúng). */
function patchOf(git: GitClient, dir: string, range: ProvenRange, show: readonly string[], config: readonly string[], specs: readonly string[], o: DiffReadOptions): Promise<string | null> {
  const names = new Set(show);
  /** `p` hay một thư mục cha của nó có trong `show`. */
  const want = (p: string): boolean => {
    for (let at = p; at !== ''; at = at.slice(0, Math.max(0, at.lastIndexOf('/')))) if (names.has(at)) return true;
    return false;
  };
  return withDiffStore(git, dir, range, { ...o, want }, (stored) => outOrTooBig(stored, dir, [...config, 'diff', '-p', ...DIFF_FLAGS, '--submodule=short', range.from, range.to, '--', ...specs], o));
}

/**
 * Patch của các file `show` trong `from..to`, một lần gọi git; `hide` luôn thắng `show`. Đường dẫn so nguyên văn (tên file có
 * `*` hay `[` không khớp file khác). `null` khi git trả quá trần đầu ra (phần đầu đã mất).
 */
export async function rangePatch(
  git: GitClient, dir: string, range: { from: string; to: string }, paths: { show: readonly string[]; hide: readonly string[] }, o: DiffReadOptions = {},
): Promise<string | null> {
  const { from, to } = range;
  assertSha(from, to);
  const proven = await compareCommits(git, dir, from, to, o.signal);
  if (proven.compared.changes.length === 0) return '';
  const specs = [...paths.show.map((p) => `:(top,literal)${p}`), ...paths.hide.map((p) => `:(top,exclude,literal)${p}`)];
  return patchOf(git, dir, proven, paths.show, ['-c', 'core.quotePath=false'], specs, o);
}

export interface FilePatch {
  patch: string;
  truncated: boolean;
  binary: boolean;
}

/**
 * Unified diff của một file trong `from..to` (dùng chung cho `session.diff`), cắt ở `maxBytes`. File đổi tên: truyền cả
 * `oldPath` để git vẫn thấy cặp đổi tên. Quá trần đầu ra của git (phần đầu đã mất) → `patch` rỗng, `truncated`.
 */
export async function filePatch(
  git: GitClient,
  dir: string,
  range: { from: string; to: string },
  file: { path: string; oldPath?: string | null },
  maxBytes: number,
  o: DiffReadOptions = {},
): Promise<FilePatch> {
  const { from, to } = range;
  assertSha(from, to);
  const paths = file.oldPath ? [file.oldPath, file.path] : [file.path];
  const proven = await compareCommits(git, dir, from, to, o.signal);
  const text = proven.compared.changes.length === 0 ? '' : await patchOf(git, dir, proven, paths, [], paths.map((p) => `:(top,literal)${p}`), o);
  if (text === null) return { patch: '', truncated: true, binary: false };
  const binary = /^Binary files .* differ$/m.test(text) && !/^@@ /m.test(text);
  if (binary) return { patch: '', truncated: false, binary: true };
  const buf = Buffer.from(text, 'utf8');
  if (buf.length <= maxBytes) return { patch: text, truncated: false, binary: false };
  return { patch: buf.subarray(0, maxBytes).toString('utf8').replace(/\uFFFD+$/, ''), truncated: true, binary: false };
}
