// Một lần đọc PR cho lịch đọc (F10 R8b, R11, R12): góp ý từ GitHub, và commit không do app đẩy tính trên kho ở máy. Lỗi thì trả
// về, không ném: không session nào đổi trạng thái vì không đọc được PR.
import type { AbortSignalLike, PrReadError, PrReading } from '@aidev/contracts';
import { type FetchCtx, FETCH_TIMEOUT_MS, checkBranch, commitOf } from './fetch.ts';
import type { GhClient } from './gh.ts';
import { type PrForeignResult, readForeignCommits } from './pr-foreign.ts';
import { type GhRate, readPr } from './pr-read.ts';

export interface PrWatchRequest {
  /** Thư mục project. */
  repo: string;
  /** Link do bước `git.pr` của máy này tạo; không bao giờ lấy từ chữ khác (R11). */
  prUrl: string;
  /** Commit app đẩy lên PR lần gần nhất. */
  pushedSha: string;
  baseBranch: string;
  signal?: AbortSignalLike;
}
export type PrWatchResult = ({ reading: PrReading; skipped: number; rate: GhRate | null } & PrForeignResult) | { error: PrReadError; rate: GhRate | null };

const NONE: PrForeignResult = { newPrReason: null, foreign: null };
const MISSING: PrForeignResult = { newPrReason: 'pr_commit_missing', foreign: null };

/** Kho chưa có commit cuối → lấy về cùng lúc branch của PR và base: "Update branch" cần cả hai mới biết commit nào là của base. */
async function commitsOf(c: FetchCtx, { repo, pushedSha, baseBranch, signal }: PrWatchRequest, { branch, headSha }: PrReading): Promise<PrForeignResult> {
  if (headSha !== pushedSha && (await commitOf(c.git, repo, headSha)) === null) {
    for (const b of [branch, baseBranch]) await checkBranch(c.git, repo, b);
    const refs = [...new Set([branch, baseBranch])].map((b) => `+refs/heads/${b}:refs/remotes/origin/${b}`);
    await c.locked(repo, signal, () => c.write(repo, ['fetch', '--no-tags', '--recurse-submodules=no', 'origin', ...refs], { timeoutMs: FETCH_TIMEOUT_MS, signal }));
  }
  return readForeignCommits(c.git, { repo, headSha, pushedSha, baseBranch, ...(signal && { signal }) });
}

export async function watchPr(c: FetchCtx, gh: GhClient | undefined, req: PrWatchRequest): Promise<PrWatchResult> {
  let rate: GhRate | null = null;
  try {
    const { stdout } = await c.git.run(req.repo, ['config', '--get', 'remote.origin.url'], { okCodes: [0, 1], signal: req.signal });
    const read = await readPr(gh, { repo: req.repo, prUrl: req.prUrl, remoteUrl: stdout.trim(), ...(req.signal && { signal: req.signal }) });
    if (!read.ok) return { error: read.error, rate };
    ({ rate } = read);
    // PR đã đóng, hoặc nằm ở fork, thì chỉ mở được PR mới: không cần biết commit nào của ai.
    // Không lấy được commit về (mất mạng, kho đang bận) thì góp ý vẫn dùng được, chỉ chưa sửa tiếp được; lần đọc sau thử lại.
    const commits = read.reading.state === 'open' && !read.reading.fork ? await commitsOf(c, req, read.reading).catch(() => MISSING) : NONE;
    if (req.signal?.aborted) return { error: 'failed', rate };
    return { reading: read.reading, skipped: read.skipped, rate, ...commits };
  } catch {
    return { error: 'failed', rate };
  }
}
