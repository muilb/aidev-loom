// Commit gần nhất đổi một file (F12 R2b, T-12-15: `project.trustInfo.diff` kèm `lastCommit`) — `git log -1`, chỉ đọc lịch sử.
import type { GitClient } from './git.ts';

export interface LastCommit {
  sha: string;
  /** `Tên <email>` của tác giả commit (tối đa 320 ký tự). */
  author: string;
}

const MAX_AUTHOR = 320;

/** Commit gần nhất từ `sha` trở về có đổi `file` (kể cả commit xoá file). Không có / ref lạ → null. */
export async function lastCommitOf(git: GitClient, root: string, sha: string, file: string): Promise<LastCommit | null> {
  if (sha.startsWith('-') || file.startsWith('-')) return null;
  const r = await git.run(root, ['log', '-1', '--format=%H%x00%an <%ae>', sha, '--', file], { okCodes: [0, 128] });
  if (r.exitCode !== 0) return null;
  const [hash, author] = r.stdout.trim().split('\0');
  if (!hash || !/^[0-9a-f]{40,64}$/.test(hash)) return null;
  return { sha: hash, author: (author ?? '').slice(0, MAX_AUTHOR) };
}
