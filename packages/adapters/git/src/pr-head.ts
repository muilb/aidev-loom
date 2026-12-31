// Lấy commit của một PR về repo của dev để tạo worktree từ đó (F10 R18; T-10-57): fetch qua `origin` nên PR từ bản fork cũng đọc được. Commit không
// nằm ở branch nào của dev, nên giữ bằng một ref riêng của app tới khi dọn worktree.
import type { AbortSignalLike } from '@aidev/contracts';
import { type FetchCtx, FETCH_TIMEOUT_MS, checkBranch, commitOf } from './fetch.ts';
import { WorkspaceError, assertFullSha } from './git.ts';
import { mergeBasesOf } from './merge-base.ts';

const KEPT = 'refs/aidev/pr/';
/** Chỗ nhận tạm trong khoá repo: PR đã đổi thì ref đang giữ cho session khác không bị đụng. */
const INCOMING = 'refs/aidev/pr-incoming';

export interface PrHeadRequest {
  repo: string;
  number: number;
  /** Commit cuối của PR đúng như người dùng đã xem. */
  headSha: string;
  /** Branch mà PR nhắm tới. */
  targetBranch: string;
  signal?: AbortSignalLike;
}

/** `baseSha`: điểm rẽ của PR khỏi `targetBranch`; `moved`: PR đã có commit khác, không giữ gì. */
export type PrHeadResult = { baseSha: string } | { moved: true };

export async function fetchPrHead(c: FetchCtx, { repo, number, headSha, targetBranch, signal }: PrHeadRequest): Promise<PrHeadResult> {
  assertFullSha(headSha, 'headSha');
  if (!Number.isSafeInteger(number) || number < 1) throw new WorkspaceError('git_failed', `Số PR không hợp lệ: ${number}`);
  await checkBranch(c.git, repo, targetBranch);
  const target = `refs/remotes/origin/${targetBranch}`;
  const sig = { signal };
  return c.locked(repo, signal, async () => {
    // Hai ref trong một lần fetch: `origin/<branch>` cũ hơn PR thì điểm rẽ lùi lại, và phần của người khác lẫn vào thay đổi của PR.
    const refspecs = [`+refs/pull/${number}/head:${INCOMING}`, `+refs/heads/${targetBranch}:${target}`];
    try {
      await c.write(repo, ['fetch', '--no-tags', '--recurse-submodules=no', 'origin', ...refspecs], { ...sig, timeoutMs: FETCH_TIMEOUT_MS });
    } catch (e) {
      throw new WorkspaceError('fetch_failed', `Chưa tải được PR #${number}: ${(e as Error).message}`);
    }
    try {
      if ((await commitOf(c.git, repo, INCOMING)) !== headSha) return { moved: true };
      const targetSha = await commitOf(c.git, repo, target);
      if (targetSha === null) throw new WorkspaceError('fetch_failed', `origin không có branch '${targetBranch}'`);
      const found = await mergeBasesOf(c.git, repo, targetSha, headSha);
      const [baseSha] = 'bases' in found ? found.bases : [];
      if (baseSha === undefined) throw new WorkspaceError('git_failed', `Không tìm được điểm rẽ của PR #${number} khỏi ${targetBranch} (${'problem' in found ? found.problem : '-'})`);
      await c.write(repo, ['update-ref', `${KEPT}${headSha}`, headSha], sig);
      return { baseSha };
    } finally {
      await c.write(repo, ['update-ref', '-d', INCOMING]);
    }
  });
}

/** Bỏ ref của các PR không còn session nào cần; `keep`: commit còn cần. */
export async function dropPrHeads(c: FetchCtx, { repo, keep, signal }: { repo: string; keep: ReadonlySet<string>; signal?: AbortSignalLike }): Promise<void> {
  const list = async (): Promise<string[]> =>
    (await c.git.out(repo, ['for-each-ref', '--format=%(refname)', KEPT], { signal })).split(/\r?\n/).filter((ref) => ref !== '' && !keep.has(ref.slice(KEPT.length)));
  if ((await list()).length === 0) return;
  await c.locked(repo, signal, async () => {
    for (const ref of await list()) await c.write(repo, ['update-ref', '-d', ref], { signal });
  });
}
