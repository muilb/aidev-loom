// Fetch branch base và chọn commit base / commit cấu hình (F10 R1, R1c; 02 §3.9, §14.1).
import fs from 'node:fs';
import path from 'node:path';
import type { AbortSignalLike, BaseMode, ProcessResult, ResolvedBase } from '@aidev/contracts';
import { WorkspaceError, isFullSha, type GitClient, type GitRunOptions } from './git.ts';
import { provenCommit, RepoObjectError } from './proven-objects.ts';
import { readOnce } from './ref-view.ts';

/** R1c: timeout của một lần fetch. */
export const FETCH_TIMEOUT_MS = 120_000;
/** R1c: các yêu cầu cùng (repo, `baseBranch`) trong 60 s dùng chung một lần fetch. */
export const FETCH_COALESCE_MS = 60_000;

export interface FetchCtx {
  git: GitClient;
  repoKey(dir: string): Promise<string>;
  locked<T>(dir: string, signal: AbortSignalLike | undefined, fn: () => Promise<T>): Promise<T>;
  write(cwd: string, args: readonly string[], opts?: GitRunOptions): Promise<ProcessResult>;
  /** Đồng hồ (ms); test truyền giả để kiểm cửa sổ gộp. */
  now(): number;
}

type FetchOutcome = { ok: true; at: number } | { ok: false; error: string };

export interface BaseResolver {
  /** Fetch `origin/<baseBranch>` (gộp trong 60 s). Không có remote `origin` → null. */
  fetchBase(req: { repo: string; baseBranch: string; signal?: AbortSignalLike }): Promise<FetchOutcome | null>;
  resolveBase(req: { repo: string; baseBranch: string; mode: BaseMode; signal?: AbortSignalLike }): Promise<ResolvedBase>;
}

/** Repo có remote `origin`. */
export async function hasOrigin(git: GitClient, repo: string): Promise<boolean> {
  const r = await git.run(repo, ['config', '--get', 'remote.origin.url'], { okCodes: [0, 1] });
  return r.exitCode === 0 && r.stdout.trim() !== '';
}

/**
 * File của ref có mà nội dung không phải sha hay symref (rỗng, cụt, rác): git coi như không có ref. Symref thì xét ref nó trỏ
 * tới; trỏ tới ref không có là chuyện thường (`origin/HEAD` sau khi remote đổi branch mặc định).
 */
async function brokenRef(git: GitClient, repo: string, ref: string, hops = 5): Promise<boolean> {
  if (hops === 0 || ref.includes('..')) return false;
  const at = await git.run(repo, ['rev-parse', '--git-path', ref], { okCodes: [0, 128] });
  if (at.exitCode !== 0) return true;
  const file = path.resolve(repo, at.stdout.replace(/\r?\n$/, ''));
  if (fs.statSync(file, { throwIfNoEntry: false })?.isFile() !== true) return false;
  const text = fs.readFileSync(file, 'latin1').trim();
  const target = /^ref:\s*(refs\/\S+)$/.exec(text)?.[1];
  if (target !== undefined) return brokenRef(git, repo, target, hops - 1);
  return !isFullSha(text);
}

/**
 * sha commit của `ref`, không có → null. Ref đầy đủ (`refs/…`) đọc **đúng tên** bằng `show-ref --verify`, không qua
 * DWIM của `rev-parse`: thiếu `refs/remotes/origin/<b>` thì `rev-parse` lại tìm `refs/heads/refs/remotes/origin/<b>`
 * hay tag cùng tên, tức branch / tag local agent tạo được trỏ tới commit không có ràng buộc nhóm (review #261 follow-up).
 * Symref dưới `refs/remotes/<r>/` (vd `origin/HEAD`) phải trỏ vào cùng `refs/remotes/<r>/`, không sang branch local.
 * Ref có mà file ref hỏng, hay commit của nó thiếu hoặc hỏng → `RepoObjectError`, không trả null như khi không có ref.
 * Trong một lần tạo session, mỗi ref chỉ đọc một lần giữa hai lệnh đổi ref (`withRefView`); các lệnh chỉ đọc chạy cùng lúc dùng chung một lần đọc (`withSharedReads`).
 */
export async function commitOf(git: GitClient, repo: string, ref: string): Promise<string | null> {
  return ref.startsWith('-') ? null : readOnce(git, `commit\0${repo}\0${ref}`, () => readCommitOf(git, repo, ref));
}

const REF_FACTS = '--format=%(refname)%00%(symref)%00%(objecttype)%00%(objectname)%00%(tree)';

/**
 * `commitOf` cho ref đầy đủ, bằng một lần gọi git thay vì ba (T-16-61). `for-each-ref` khớp đúng tên, không DWIM; `%(tree)` buộc git đọc commit nên
 * commit thiếu cũng lộ ra. Git không băm lại object ở đây, nên commit chưa kiểm lần nào thì `provenCommit` băm (thêm một lần gọi git, đã kiểm rồi thì
 * nhớ): hỏng → ném. Mọi trường hợp khác thường (không có ref, ref hỏng, tag) → `undefined`, để `readCommitOf` xét kỹ.
 */
async function wholeRef(git: GitClient, repo: string, ref: string): Promise<string | null | undefined> {
  const r = await git.run(repo, ['for-each-ref', REF_FACTS, ref], { okCodes: [0, 1, 128] });
  const [, symref = '', type, sha = '', tree = ''] = r.exitCode === 0 ? (r.stdout.split('\n').map((l) => l.trimEnd().split('\0')).find(([name]) => name === ref) ?? []) : [];
  if (type !== 'commit' || !isFullSha(sha) || !isFullSha(tree)) return undefined;
  const remote = /^refs\/remotes\/[^/]+\//.exec(ref)?.[0];
  if (remote !== undefined && symref !== '' && !symref.startsWith(remote)) return null;
  await provenCommit(git, repo, sha);
  return sha;
}

async function readCommitOf(git: GitClient, repo: string, ref: string, retried = false): Promise<string | null> {
  const broken = (): RepoObjectError => new RepoObjectError(repo, `không đọc được commit của ${ref}`);
  let spec = ref;
  if (ref.startsWith('refs/')) {
    const whole = await wholeRef(git, repo, ref);
    if (whole !== undefined) return whole;
    const remote = /^refs\/remotes\/[^/]+\//.exec(ref)?.[0];
    if (remote !== undefined) {
      const sym = await git.run(repo, ['symbolic-ref', '-q', ref], { okCodes: [0, 1, 128] });
      if (sym.exitCode === 0 && !sym.stdout.trim().startsWith(remote)) return null;
    }
    const exact = await git.run(repo, ['show-ref', '--verify', '--hash', ref], { okCodes: [0, 1, 128] });
    const hash = exact.exitCode === 0 ? exact.stdout.trim() : '';
    if (!isFullSha(hash)) {
      // `-q`: mã 1 = không có ref; lỗi khác = ref trỏ tới object không có trong kho.
      const quiet = await git.run(repo, ['show-ref', '--verify', '-q', ref], { okCodes: [0, 1, 128] });
      if (quiet.exitCode === 1 && !(await brokenRef(git, repo, ref))) return null;
      // Lần sau lại có: ref vừa được tạo (dev đang fetch) thì đọc lại một lần.
      if (quiet.exitCode === 0 && !retried) return readCommitOf(git, repo, ref, true);
      throw broken();
    }
    spec = hash;
  }
  const r = await git.run(repo, ['rev-parse', '--verify', '-q', `${spec}^{commit}`], { okCodes: [0, 1, 128] });
  if (r.exitCode === 0) return r.stdout.trim();
  if (isFullSha(ref)) return null;
  // Tên vẫn ra được sha: ref có, commit thì không đọc được.
  if (spec !== ref || (await git.run(repo, ['rev-parse', '--verify', '-q', ref], { okCodes: [0, 1, 128] })).exitCode === 0) throw broken();
  if (ref === 'HEAD' && (await brokenRef(git, repo, ref))) throw broken();
  return null;
}

export async function checkBranch(git: GitClient, repo: string, branch: string): Promise<void> {
  const r = await git.run(repo, ['check-ref-format', `refs/heads/${branch}`], { okCodes: [0, 1] });
  if (branch.startsWith('-') || r.exitCode !== 0) throw new WorkspaceError('git_failed', `Tên branch base không hợp lệ: ${branch}`);
}

interface Shared {
  at: number;
  promise: Promise<FetchOutcome>;
}

/** Chờ `p`; `signal` huỷ thì trả lỗi ngay cho người gọi này, lần fetch dùng chung vẫn chạy tiếp cho session khác. */
function untilAborted(p: Promise<FetchOutcome>, signal: AbortSignalLike | undefined): Promise<FetchOutcome> {
  if (!signal) return p;
  const aborted: FetchOutcome = { ok: false, error: 'Đã huỷ khi chờ fetch' };
  if (signal.aborted) return Promise.resolve(aborted);
  return new Promise((resolve) => {
    const onAbort = (): void => resolve(aborted);
    signal.addEventListener('abort', onAbort, { once: true });
    void p.then((out) => {
      signal.removeEventListener('abort', onAbort);
      resolve(out);
    });
  });
}

async function localBase(git: GitClient, repo: string, b: string): Promise<ResolvedBase> {
  const sha = await commitOf(git, repo, `refs/heads/${b}`);
  if (!sha) throw new WorkspaceError('git_failed', `Không có branch base local '${b}'`);
  return { baseSha: sha, baseRef: b, stale: false };
}

export function createBaseResolver(c: FetchCtx): BaseResolver {
  const inflight = new Map<string, Shared>();
  /** Lần fetch thành công gần nhất theo (repo, base), cho "fetch lần cuối lúc …" khi lần này lỗi. */
  const lastOk = new Map<string, number>();

  /**
   * Lần fetch dùng chung: không nhận `signal` của session nào (một session huỷ không làm hỏng lần fetch của các session
   * khác); chỉ timeout 120 s giới hạn nó. Lỗi → bỏ khỏi cửa sổ gộp ngay để lần gọi sau fetch lại (R1c gộp lần fetch,
   * không gộp lỗi).
   */
  const sharedFetch = (repo: string, b: string, key: string): Shared => {
    const at = c.now();
    const entry: Shared = {
      at,
      promise: c
        .locked(repo, undefined, () =>
          c.write(repo, ['fetch', '--no-tags', '--recurse-submodules=no', 'origin', `+refs/heads/${b}:refs/remotes/origin/${b}`], {
            timeoutMs: FETCH_TIMEOUT_MS,
          }),
        )
        .then(
          (): FetchOutcome => {
            lastOk.set(key, at);
            return { ok: true, at };
          },
          (e: unknown): FetchOutcome => {
            if (inflight.get(key) === entry) inflight.delete(key);
            return { ok: false, error: (e as Error).message };
          },
        ),
    };
    inflight.set(key, entry);
    return entry;
  };

  /** `fetchBase` khi bên gọi đã kiểm tên branch và có `origin`. */
  const fetchOrigin = async (repo: string, baseBranch: string, signal: AbortSignalLike | undefined): Promise<FetchOutcome> => {
    const key = `${await c.repoKey(repo)}\0${baseBranch}`;
    const prev = inflight.get(key);
    // Gộp khi lần fetch trước đang chạy hoặc đã thành công trong 60 s; lần lỗi đã bị bỏ khỏi `inflight`.
    const entry = prev && c.now() - prev.at < FETCH_COALESCE_MS ? prev : sharedFetch(repo, baseBranch, key);
    return untilAborted(entry.promise, signal);
  };

  const fetchBase: BaseResolver['fetchBase'] = async ({ repo, baseBranch, signal }) => {
    await checkBranch(c.git, repo, baseBranch);
    return (await hasOrigin(c.git, repo)) ? fetchOrigin(repo, baseBranch, signal) : null;
  };

  const lastFetchedAt = async (repo: string, b: string): Promise<number | undefined> =>
    lastOk.get(`${await c.repoKey(repo)}\0${b}`);

  return {
    fetchBase,
    async resolveBase({ repo, baseBranch: b, mode, signal }) {
      await checkBranch(c.git, repo, b);
      const remote = await hasOrigin(c.git, repo);
      if (typeof mode === 'object') {
        // Fork: commit nguồn là base; không fetch. `baseRef` giữ kiểu của base (origin/<b> khi có remote).
        if (!isFullSha(mode.forkSha) || (await commitOf(c.git, repo, mode.forkSha)) !== mode.forkSha) {
          throw new WorkspaceError('git_failed', `Commit nguồn của fork không có trong repo: ${mode.forkSha}`);
        }
        return { baseSha: mode.forkSha, baseRef: remote ? `origin/${b}` : b, stale: false };
      }
      // Base local khi dev chọn hoặc repo không có remote (R1).
      if (mode === 'local' || !remote) return localBase(c.git, repo, b);
      const out = await fetchOrigin(repo, b, signal);
      const sha = await commitOf(c.git, repo, `refs/remotes/origin/${b}`);
      if (!sha) {
        const why = !out.ok ? out.error : `origin không có branch '${b}'`;
        throw new WorkspaceError('fetch_failed', `Chưa fetch được origin/${b} (${why}). Có thể chọn base local.`);
      }
      if (out.ok) return { baseSha: sha, baseRef: `origin/${b}`, fetchedAt: out.at, stale: false };
      const at = await lastFetchedAt(repo, b);
      return { baseSha: sha, baseRef: `origin/${b}`, ...(at !== undefined ? { fetchedAt: at } : {}), stale: true };
    },
  };
}
