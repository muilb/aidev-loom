// Commit gần nhất đổi một file (F12 R2b, T-12-15: `project.trustInfo.diff` kèm `lastCommit`) — `git log -1`, chỉ đọc lịch sử.
// Tác giả lấy từ nội dung commit đã kiểm mã băm, và file ở commit đó phải đúng là file ở commit được hỏi.
import { isFullSha, type GitClient } from './git.ts';
import { RepoObjectError, entryAt, provenCommit } from './proven-objects.ts';

export interface LastCommit {
  sha: string;
  /** `Tên <email>` của tác giả commit (tối đa 320 ký tự). */
  author: string;
}

const MAX_AUTHOR = 320;

/** `Tên <email>` ở dòng `author` của commit (`body` latin1), giải mã theo `encoding` ghi trong commit như git; không có → ''. */
function authorOf(body: string): string {
  const head = body.slice(0, body.indexOf('\n\n') + 1);
  const [, name = '', email = ''] = /^author ([^\n<]*)<([^\n>]*)>/m.exec(head) ?? [];
  const bytes = Buffer.from(`${name.trim()} <${email}>`, 'latin1');
  const label = /^encoding ([^\n]+)$/m.exec(head)?.[1] ?? 'utf-8';
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    return bytes.toString('utf8');
  }
}

/** Commit gần nhất từ `sha` (sha đầy đủ 40 / 64 hex) trở về có đổi `file` (đúng tên, không hiểu là mẫu; kể cả commit xoá file). Không có / ref, nhánh hay sha rút gọn → null; commit tìm được mà không đọc được đúng nội dung, hay file ở đó khác file ở `sha` → `RepoObjectError`. */
export async function lastCommitOf(git: GitClient, root: string, sha: string, file: string): Promise<LastCommit | null> {
  if (!isFullSha(sha) || file.startsWith('-')) return null;
  const r = await git.run(root, ['--literal-pathspecs', 'log', '-1', '--format=%H', sha, '--', file], { okCodes: [0, 128] });
  if (r.exitCode !== 0) return null;
  const hash = r.stdout.trim();
  if (!isFullSha(hash)) return null;
  const { body } = await provenCommit(git, root, hash);
  // `git log` dừng ở commit đầu tiên có file khác commit cha, nên từ đó tới `sha` file không đổi (hoặc cùng không có).
  const [then, now] = [await entryAt(git, root, hash, file), await entryAt(git, root, sha, file)];
  if (then?.oid !== now?.oid || then?.mode !== now?.mode) throw new RepoObjectError(root, `lịch sử của ${file} không khớp nội dung ở commit ${sha}`);
  return { sha: hash, author: authorOf(body).slice(0, MAX_AUTHOR) };
}
