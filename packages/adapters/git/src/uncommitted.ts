// File trong một thư mục mà working tree khác một commit (F12 R6c, R17, AC-12-13; T-12-17: cờ "chưa commit" của `.aidev/`):
// file theo dõi đã sửa / xoá so với commit (`git diff --name-only <sha>`) + file mới chưa theo dõi (`git ls-files --others`).
// Chỉ đọc; không đụng index hay working tree.
import type { GitClient } from './git.ts';

const MAX_FILES = 500;

/** Đường dẫn `/` từ gốc repo, sắp xếp, tối đa 500. `sha` lạ / không phải repo → null. */
export async function uncommittedFiles(git: GitClient, root: string, sha: string, dir: string): Promise<string[] | null> {
  if (sha.startsWith('-') || dir.startsWith('-')) return null;
  const diff = await git.run(root, ['diff', '--name-only', '-z', '--no-renames', sha, '--', dir], { okCodes: [0, 128] });
  if (diff.exitCode !== 0) return null;
  const others = await git.run(root, ['ls-files', '--others', '--exclude-standard', '-z', '--', dir], { okCodes: [0, 128] });
  if (others.exitCode !== 0) return null;
  const all = new Set([...diff.stdout.split('\0'), ...others.stdout.split('\0')].filter((p) => p !== ''));
  return [...all].sort().slice(0, MAX_FILES);
}
