// Kiểm file bị `.gitignore` (mọi cấp, `.git/info/exclude`, `core.excludesFile`) — engine-host nối vào `rt.gitIgnored`
// của `project.files` (F04 R4, T-04-24). Chỉ đọc; đường dẫn qua stdin (`-z`) nên không bị hiểu nhầm thành option.
import type { GitClient } from './git.ts';

/**
 * Trong `paths` (tương đối với `root`, dấu `/` hoặc `\`), trả tập các đường dẫn bị ignore — đúng chuỗi đã truyền vào.
 * File đã được track không bị coi là ignore (hành vi mặc định của `git check-ignore`).
 * `git check-ignore` trả exit 1 khi không có file nào bị ignore: đó là kết quả rỗng, không phải lỗi.
 */
export async function checkIgnored(git: GitClient, root: string, paths: readonly string[]): Promise<Set<string>> {
  const wanted = paths.filter((p) => p.length > 0 && !p.includes('\0'));
  if (wanted.length === 0) return new Set();
  const res = await git.run(root, ['check-ignore', '-z', '--stdin'], { stdin: `${wanted.join('\0')}\0`, okCodes: [0, 1] });
  if (res.exitCode === 1) return new Set();
  const hit = new Set(res.stdout.split('\0').filter((p) => p.length > 0));
  // git trả lại đúng chuỗi đầu vào; lọc theo đầu vào để không bao giờ trả đường dẫn lạ.
  return new Set(wanted.filter((p) => hit.has(p)));
}
