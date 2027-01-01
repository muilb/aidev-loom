// `git.commit` của session (F10 R4): danh tính của dev, trailer, không hook, không ký; base phải còn là tổ tiên HEAD.
import type { AbortSignalLike, GitIdentity, GitTrailer, ProcessResult } from '@aidev/contracts';
import { GIT_TRAILER_KEYS } from '@aidev/contracts';
import { assertCommitSafe } from './clean.ts';
import { WorkspaceError, type GitClient, type GitRunOptions } from './git.ts';

const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
/** Ký tự làm hỏng dòng `Tên <email>` của commit hoặc dòng trailer. */
const BAD = /[\r\n\0<>]/;

export interface CommitCtx {
  git: GitClient;
  locked<T>(dir: string, signal: AbortSignalLike | undefined, fn: () => Promise<T>): Promise<T>;
  write(cwd: string, args: readonly string[], opts?: GitRunOptions): Promise<ProcessResult>;
}

export interface SessionCommitRequest {
  worktree: string;
  message: string;
  identity: GitIdentity;
  trailers: readonly GitTrailer[];
  baseSha: string;
  /** Gitdir của worktree từ `addWorktree`: có thì kiểm cả gốc trước `add -A` (`assertCommitSafe`). */
  gitDir?: string;
  signal?: AbortSignalLike;
}

/** Danh tính rỗng / có ký tự xuống dòng hay `<>` → lỗi; không bao giờ dùng danh tính dự phòng (R4). */
export function checkIdentity(id: GitIdentity): void {
  const name = id.name.trim();
  const email = id.email.trim();
  if (name === '' || email === '' || BAD.test(name) || BAD.test(email)) {
    throw new WorkspaceError('git_failed', 'Thiếu hoặc sai danh tính git (user.name / user.email) của dev');
  }
}

/** Message + một khối trailer cuối (mỗi trailer một dòng, `AI-Agent` lặp được). */
export function commitMessage(message: string, trailers: readonly GitTrailer[]): string {
  for (const t of trailers) {
    if (!(GIT_TRAILER_KEYS as readonly string[]).includes(t.key) || t.value.trim() === '' || /[\r\n\0]/.test(t.value)) {
      throw new WorkspaceError('git_failed', `Trailer không hợp lệ: ${t.key}`);
    }
  }
  const body = message.replace(/\s+$/, '');
  if (body === '') throw new WorkspaceError('git_failed', 'Message commit rỗng');
  if (trailers.length === 0) return `${body}\n`;
  return `${body}\n\n${trailers.map((t) => `${t.key}: ${t.value.trim()}`).join('\n')}\n`;
}

/** `sha: null` khi không có thay đổi. `baseSha` không còn là tổ tiên HEAD → `base_not_ancestor`. */
export async function commitSession(c: CommitCtx, req: SessionCommitRequest): Promise<{ sha: string | null }> {
  checkIdentity(req.identity);
  if (!SHA.test(req.baseSha)) throw new WorkspaceError('git_failed', `baseSha không phải sha đầy đủ: ${req.baseSha}`);
  const text = commitMessage(req.message, req.trailers);
  const sig = { signal: req.signal };
  return c.locked(req.worktree, req.signal, async () => {
    const anc = await c.git.run(req.worktree, ['merge-base', '--is-ancestor', req.baseSha, 'HEAD'], { ...sig, okCodes: [0, 1, 128] });
    if (anc.exitCode !== 0) {
      throw new WorkspaceError('base_not_ancestor', `baseSha ${req.baseSha} không còn là tổ tiên của HEAD (lịch sử đã bị rebase / reset)`);
    }
    await assertCommitSafe(c.git, req.worktree, req.gitDir, req.signal);
    await c.write(req.worktree, ['add', '-A'], sig);
    // `add -A` có thể đã thêm gitlink mới (repo lồng agent tạo, gitlink agent gỡ khỏi index): kiểm lại trước `commit`.
    await assertCommitSafe(c.git, req.worktree, req.gitDir, req.signal);
    const diff = await c.git.run(req.worktree, ['diff', '--cached', '--quiet'], { ...sig, okCodes: [0, 1] });
    if (diff.exitCode === 0) return { sha: null };
    const who = ['-c', `user.name=${req.identity.name.trim()}`, '-c', `user.email=${req.identity.email.trim()}`];
    await c.write(req.worktree, [...who, 'commit', '-q', '--no-verify', '--no-gpg-sign', '--cleanup=whitespace', '-F', '-'], {
      ...sig,
      stdin: text,
    });
    return { sha: await c.git.out(req.worktree, ['rev-parse', 'HEAD'], sig) };
  });
}
