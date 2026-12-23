// Commit gần nhất đổi một file (F12 R2b, T-12-15: `project.trustInfo.diff` kèm `lastCommit`) — `git log -1`, chỉ đọc lịch sử.
import type { GitClient } from './git.ts';

export interface LastCommit {
  sha: string;
  /** `Tên <email>` của tác giả commit (tối đa 320 ký tự). */
  author: string;
}

const MAX_AUTHOR = 320;
const FULL_SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

/** Commit gần nhất từ `sha` (sha đầy đủ 40 / 64 hex) trở về có đổi `file` (đúng tên, không hiểu là mẫu; kể cả commit xoá file). Không có / ref, nhánh hay sha rút gọn → null. */
export async function lastCommitOf(git: GitClient, root: string, sha: string, file: string): Promise<LastCommit | null> {
  if (!FULL_SHA.test(sha) || file.startsWith('-')) return null;
  const r = await git.run(root, ['--literal-pathspecs', 'log', '-1', '--format=%H%x00%an <%ae>', sha, '--', file], { okCodes: [0, 128] });
  if (r.exitCode !== 0) return null;
  const [hash, author] = r.stdout.trim().split('\0');
  if (!hash || !FULL_SHA.test(hash)) return null;
  return { sha: hash, author: (author ?? '').slice(0, MAX_AUTHOR) };
}
