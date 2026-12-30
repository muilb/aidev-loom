// Cổng `RepoRootPort` của đề xuất `checks.yaml` (F08 R13, T-08-26): đọc file ở gốc repo tại một commit bằng adapters/git, không đọc
// cây làm việc.
import { type GitClient, readFileAt, rootFilesAt } from '@aidev/adapter-git';
import type { RepoRootPort } from '@aidev/service-project';

export function repoRootPort(git: GitClient): RepoRootPort {
  return {
    rootFiles: (root, sha) => rootFilesAt(git, root, sha),
    async readText(root, sha, file, maxBytes) {
      const f = await readFileAt(git, root, sha, file, maxBytes);
      return f !== null && 'text' in f ? f.text : null;
    },
  };
}
