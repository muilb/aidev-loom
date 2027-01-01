// File trong một thư mục mà working tree khác một commit (F12 R6c, R17, AC-12-13; T-12-17: cờ "chưa commit" của `.aidev/`):
// file theo dõi đã sửa / xoá so với commit (`git diff`) + file mới chưa theo dõi (`git ls-files --others`).
// Chỉ đọc; không đụng index hay working tree.
import type { GitClient } from './git.ts';

const MAX_FILES = 500;

/**
 * File theo dõi khác `sha`. `git diff <sha> -- <dir>` duyệt cả index theo bình phương số file nằm ngoài `dir` (repo 100 000 file: 20 giây), nên
 * hỏi riêng index so với commit và working tree so với index. File khác ở cả hai chặng có thể đã về đúng bản của commit: lúc đó mới cần
 * lệnh chậm. Cả repo (`.`) thì không file nào nằm ngoài.
 */
async function changedFiles(git: GitClient, root: string, sha: string, dir: string): Promise<string[] | null> {
  const names = async (...args: string[]): Promise<string[] | null> => {
    const res = await git.run(root, ['diff', '--name-only', '-z', '--no-renames', ...args, '--', dir], { okCodes: [0, 128] });
    return res.exitCode === 0 ? res.stdout.split('\0') : null;
  };
  if (dir === '.') return names(sha);
  const [staged, edited] = await Promise.all([names('--cached', sha), names()]);
  if (!staged || !edited) return null;
  const twice = new Set(edited.filter((p) => p !== ''));
  return staged.some((p) => twice.has(p)) ? names(sha) : [...staged, ...edited];
}

/** Đường dẫn `/` từ gốc repo, sắp xếp, tối đa 500 (quá thì giữ file nông trước: `.aidev/project.yml` trước `.aidev/memory/…`). `sha` lạ / không phải repo → null. */
export async function uncommittedFiles(git: GitClient, root: string, sha: string, dir: string): Promise<string[] | null> {
  if (sha.startsWith('-') || dir.startsWith('-')) return null;
  const [changed, others] = await Promise.all([
    changedFiles(git, root, sha, dir),
    git.run(root, ['ls-files', '--others', '--exclude-standard', '-z', '--', dir], { okCodes: [0, 128] }),
  ]);
  if (changed === null || others.exitCode !== 0) return null;
  const all = new Set([...changed, ...others.stdout.split('\0')].filter((p) => p !== ''));
  const depth = (p: string) => p.split('/').length;
  return [...all].sort().sort((a, b) => depth(a) - depth(b)).slice(0, MAX_FILES).sort();
}
