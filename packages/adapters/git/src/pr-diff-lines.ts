// Các dòng mà PR đổi, ở bản mới của từng file (F10 R22; ADR-036; T-10-64): GitHub từ chối cả bản review nếu một nhận xét gắn sai dòng, nên chỉ lấy
// đúng dòng đổi, không lấy dòng ngữ cảnh.
import type { PrDiffLines } from '@aidev/contracts';
import { commitOf } from './fetch.ts';
import type { GitClient } from './git.ts';

const MAX_BYTES = 64 * 1024 * 1024;
const MAX_RANGES = 2000;
const MAX_PATH = 1024;
/**
 * `diff-tree` chỉ còn đọc `diff.renameLimit` của người dùng, nên ghi rõ trần (`-l`, bằng mặc định của git). Đổi tên tính như GitHub, vì file đổi
 * tên coi là mới thì dòng không đổi cũng lọt vào.
 */
const ARGS = ['diff-tree', '-r', '-p', '-U0', '-M', '-l1000', '--no-ext-diff', '--no-textconv', '--no-color', '--ignore-submodules=all', '--src-prefix=a/', '--dst-prefix=b/'];

/** Đọc bản vá không có dòng ngữ cảnh. Đếm dòng theo đầu khối, vì dòng thêm vào có thể trông như đầu file (`+++ b/x`). */
export function diffLinesIn(patch: string): PrDiffLines {
  const files = new Map<string, [number, number][]>();
  const lines = patch.split('\n');
  let ranges: [number, number][] | undefined;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk) {
      const [removed, from, added] = [Number(hunk[1] ?? 1), Number(hunk[2]), Number(hunk[3] ?? 1)];
      if (added > 0 && ranges && ranges.length < MAX_RANGES) ranges.push([from, from + added - 1]);
      for (let left = removed + added; left > 0; i++) if (!lines[i + 1]?.startsWith('\\')) left -= 1;
    } else if (line.startsWith('+++ ')) {
      // Git thêm tab sau tên có khoảng trắng. Tên có ký tự lạ thì git đặt trong ngoặc kép: bỏ, nhận xét ở file đó vào phần chung.
      const file = /^\+\+\+ b\/([^\t]+)\t?$/.exec(line)?.[1];
      ranges = file === undefined || file.length > MAX_PATH ? undefined : [];
      if (file !== undefined && ranges) files.set(file, ranges);
    }
  }
  return Object.fromEntries([...files].filter(([, r]) => r.length > 0));
}

/** `null`: máy không còn đủ commit của PR (worktree đã dọn), hoặc thay đổi quá lớn để đọc; khi đó mọi nhận xét vào phần chung. */
export async function prDiffLines(git: GitClient, { repo, baseSha, headSha }: { repo: string; baseSha: string; headSha: string }): Promise<PrDiffLines | null> {
  try {
    for (const sha of [baseSha, headSha]) if ((await commitOf(git, repo, sha)) !== sha) return null;
    const r = await git.run(repo, ['-c', 'core.quotePath=false', ...ARGS, baseSha, headSha, '--'], { maxOutputBytes: MAX_BYTES });
    return r.truncated ? null : diffLinesIn(r.stdout);
  } catch {
    return null;
  }
}
