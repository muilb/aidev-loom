// Worktree tạo dở vì engine dừng giữa `addWorktree` (F10 R1, T-10-21). Trước khi tạo, engine ghi dấu `<worktree>.creating`
// cạnh thư mục (`creating-mark.ts`); tạo xong thì xoá dấu rồi agent mới chạy. Còn dấu nghĩa là chưa ai làm gì trong thư mục đó, nên lần chạy lại
// gỡ phần dở và tạo mới. Vẫn kiểm từng file trước khi gỡ: có thứ không phải do git đang ghi thì để nguyên.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AbortSignalLike, HalfWorktreeForeign } from '@aidev/contracts';
import { canonicalPath, pathKey } from '@aidev/adapter-process';
import { clearCreating, type HalfWorktree } from './creating-mark.ts';
import { WorkspaceError, listAll, pinGit, type GitClient } from './git.ts';
import type { PushCtx } from './push.ts';

export interface WorktreeEntry {
  path: string;
  head?: string;
  branch?: string;
}

export async function worktreeEntries(git: GitClient, repo: string, signal?: AbortSignalLike): Promise<WorktreeEntry[]> {
  const { stdout } = await git.run(repo, ['worktree', 'list', '--porcelain', '-z'], { signal });
  const all: WorktreeEntry[] = [];
  for (const f of stdout.split('\0')) {
    const cur = all.at(-1);
    if (f.startsWith('worktree ')) all.push({ path: f.slice('worktree '.length) });
    else if (cur && f.startsWith('HEAD ')) cur.head = f.slice('HEAD '.length);
    else if (cur && f.startsWith('branch ')) cur.branch = f.slice('branch '.length);
  }
  return all;
}

const isAt = (worktree: string): ((e: WorktreeEntry) => boolean) => {
  const keys = new Set([pathKey(worktree), pathKey(canonicalPath(worktree))]);
  return (e) => keys.has(pathKey(e.path));
};

/** Bản ghi của `worktree` trong repo chính. */
export const worktreeEntry = async (git: GitClient, repo: string, worktree: string, signal?: AbortSignalLike): Promise<WorktreeEntry | undefined> =>
  (await worktreeEntries(git, repo, signal)).find(isAt(worktree));

export const hasBranch = async (git: GitClient, repo: string, branch: string): Promise<boolean> =>
  (await git.run(repo, ['rev-parse', '--verify', '-q', `refs/heads/${branch}`], { okCodes: [0, 1] })).exitCode === 0;

/** Git không còn bản ghi worktree và branch của lần tạo đó. Không đọc được → `false`. */
export async function isForgotten(git: GitClient, h: Pick<HalfWorktree, 'repo' | 'path' | 'branch'>): Promise<boolean> {
  try {
    return !(await hasBranch(git, h.repo, h.branch)) && (await worktreeEntry(git, h.repo, h.path)) === undefined;
  } catch {
    return false;
  }
}

/** Bị dừng giữa chừng thì mỗi luồng ghi của git để lại nhiều nhất một file cụt. */
const MAX_CUT_FILES = 64;
const MAX_CUT_BYTES = 256 * 1024 * 1024;
/** Index tạm phải liệt kê đủ từng file, dù repo đặt sparse hay `ignoreStat`. */
const PLAIN_INDEX = ['core.ignoreStat=false', 'core.splitIndex=false', 'core.sparseCheckout=false', 'index.sparse=false'].flatMap((c) => ['-c', c]);

const stat = (p: string): fs.Stats | undefined => fs.lstatSync(p, { throwIfNoEntry: false });

/** File khác commit nhưng chỉ là phần đầu của nội dung git đang ghi (kể cả sau filter và đổi cuối dòng). */
async function isCut(git: GitClient, h: HalfWorktree, rel: string, opts: { signal: AbortSignalLike | undefined; env: Record<string, string> }): Promise<boolean> {
  const file = path.join(h.path, rel);
  const st = stat(file);
  if (!st?.isFile() || st.size > MAX_CUT_BYTES) return false;
  if (st.size === 0) return true;
  const full = await listAll(git, h.path, ['cat-file', '--filters', `${h.startSha}:${rel}`], { ...opts, stdoutEncoding: 'latin1' });
  return full.stdout.startsWith(fs.readFileSync(file, 'latin1'));
}

/** Thứ đầu tiên trong thư mục dở không phải do lần tạo đó sinh ra; `null` = không có. */
export async function foreignIn(git: GitClient, h: HalfWorktree, signal?: AbortSignalLike): Promise<HalfWorktreeForeign | null> {
  const moved = async (): Promise<HalfWorktreeForeign | null> => {
    const ref = await git.run(h.repo, ['rev-parse', '--verify', '-q', `refs/heads/${h.branch}`], { signal, okCodes: [0, 1] });
    if (ref.exitCode === 0 && ref.stdout.trim() !== h.startSha) return { reason: 'commit' };
    const entries = await worktreeEntries(git, h.repo, signal);
    const here = isAt(h.path);
    const user = entries.find((e) => e.branch === `refs/heads/${h.branch}` && !here(e));
    if (user) return { reason: 'branch_used', path: user.path };
    const head = entries.find(here)?.head;
    // Chưa ghi xong HEAD thì git báo toàn số 0.
    return head === undefined || /^0+$/.test(head) || head === h.startSha ? null : { reason: 'commit' };
  };
  const why = await moved();
  const root = stat(h.path);
  if (why !== null || !root) return why;
  // Phải là thư mục thật nằm ngay trong thư mục worktree của app, không phải link trỏ ra ngoài.
  const real = path.join(fs.realpathSync.native(path.dirname(h.path)), path.basename(h.path));
  if (!root.isDirectory() || pathKey(fs.realpathSync.native(h.path)) !== pathKey(real)) return { reason: 'not_folder' };
  if (stat(path.join(h.path, '.git'))?.isDirectory()) return { reason: 'repo', path: '.git' };

  // So với commit bằng repo chính và index tạm: gitdir của worktree dở có thể thiếu file.
  const common = path.resolve(h.repo, await git.out(h.repo, ['rev-parse', '--git-common-dir'], { signal }));
  const pinned = pinGit(git, h.path, common);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-half-index-'));
  const opts = { signal, env: { GIT_INDEX_FILE: path.join(tmp, 'index') } };
  try {
    await pinned.run(h.path, [...PLAIN_INDEX, 'read-tree', h.startSha], opts);
    const others = (await listAll(pinned, h.path, [...PLAIN_INDEX, 'ls-files', '--others', '-z'], opts)).stdout;
    if (others !== '') return { reason: 'file', path: others.split('\0')[0] ?? '?' };
    await listAll(pinned, h.path, [...PLAIN_INDEX, 'update-index', '-q', '--really-refresh'], { ...opts, okCodes: [0, 1] });
    const { stdout } = await listAll(pinned, h.path, [...PLAIN_INDEX, 'diff-files', '--name-only', '-z', '--diff-filter=d', '--ignore-submodules=all'], opts);
    const changed = stdout.split('\0').filter((f) => f !== '');
    for (const rel of changed.slice(0, MAX_CUT_FILES)) if (!(await isCut(pinned, h, rel, opts))) return { reason: 'file', path: rel };
    const more = changed[MAX_CUT_FILES];
    return more === undefined ? null : { reason: 'file', path: more };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
  }
}

/** Submodule đã tải về, hay repo ai đó tạo bên trong: không so được với commit của repo chính nên không tự gỡ. */
export async function nestedRepoIn(worktree: string): Promise<string | null> {
  if (!stat(worktree)) return null;
  const names = await fs.promises.readdir(worktree, { recursive: true });
  return names.find((n) => n !== '.git' && path.basename(n).toLowerCase() === '.git') ?? null;
}

/** Gỡ thư mục, bản ghi worktree và branch của lần tạo dở, trong khoá repo (INV-19). Kiểm lại ngay trước khi xoá: chờ khoá có thể lâu. */
export async function discardHalfWorktree(c: PushCtx, h: HalfWorktree, signal?: AbortSignalLike): Promise<void> {
  await c.locked(h.repo, signal, async () => {
    const late = await wipeUnlessForeign(c, h, signal);
    if (late !== null) throw hasForeign(h.path, late);
  });
}

/** Chỉ gọi khi đang giữ khoá repo. Có thứ không phải do lần tạo đó thì trả về nó và không gỡ gì. */
async function wipeUnlessForeign(c: PushCtx, h: HalfWorktree, signal?: AbortSignalLike): Promise<HalfWorktreeForeign | null> {
  const foreign = await foreignIn(c.git, h, signal);
  if (foreign !== null) return foreign;
  const nested = await nestedRepoIn(h.path);
  if (nested !== null) return { reason: 'repo', path: nested.replaceAll(path.sep, '/') };
  const entry = await worktreeEntry(c.git, h.repo, h.path, signal);
  // Node thử lại ở từng cấp thư mục nên thời gian chờ nhân lên theo độ sâu, mà khoá repo đang giữ: thử ít thôi, còn dấu cho lần sau.
  await fs.promises.rm(h.path, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  // Hai `--force`: git khoá bản ghi trong lúc tạo.
  if (entry) await c.write(h.repo, ['worktree', 'remove', '--force', '--force', entry.path]);
  // Kèm sha: branch vừa có commit mới thì git từ chối xoá.
  if (await hasBranch(c.git, h.repo, h.branch)) await c.write(h.repo, ['update-ref', '-d', `refs/heads/${h.branch}`, h.startSha]);
  return null;
}

/** `busy`: session vừa chạy lại nên thư mục là của nó. `foreign`: có thứ không phải do lần tạo đó, không gỡ gì. */
export type RemoveHalfResult = { state: 'removed' | 'busy' } | { state: 'foreign'; foreign: HalfWorktreeForeign };

/**
 * Gỡ thư mục dở khi người dùng dọn (F10 R9), cùng phép kiểm với `discardHalfWorktree`. `idle` đọc lại trạng thái session sau khi đã giữ khoá:
 * chờ khoá có thể lâu, và session chạy lại thì phải đợi khoá này mới tạo được worktree mới.
 */
export async function removeHalfWorktree(c: PushCtx, h: HalfWorktree, idle: () => boolean, signal?: AbortSignalLike): Promise<RemoveHalfResult> {
  return c.locked(h.repo, signal, async (): Promise<RemoveHalfResult> => {
    if (!idle()) return { state: 'busy' };
    const foreign = await wipeUnlessForeign(c, h, signal);
    if (foreign !== null) return { state: 'foreign', foreign };
    // Session vừa chạy lại thì dấu này là của lần tạo mới.
    if (idle()) await clearCreating(h.path);
    return { state: 'removed' };
  });
}

export const cannotReuse = (worktree: string, why: string): WorkspaceError =>
  new WorkspaceError('git_failed', `Thư mục worktree ${worktree} đã có (lần chạy trước dừng giữa chừng) nhưng không nhận lại được: ${why}. Gỡ nó (git worktree remove --force) rồi chạy lại.`);

const FOREIGN_TEXT: Readonly<Record<HalfWorktreeForeign['reason'], string>> = {
  file: 'file', commit: 'branch đã có commit khác', repo: 'repo bên trong', branch_used: 'branch đang được dùng ở', not_folder: 'không phải thư mục thật',
};
export const hasForeign = (worktree: string, { reason, path: at = '' }: HalfWorktreeForeign): WorkspaceError =>
  cannotReuse(worktree, `có thứ không phải do lần tạo đó: ${FOREIGN_TEXT[reason]} ${at}`.trimEnd());
