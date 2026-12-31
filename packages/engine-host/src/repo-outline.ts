// Cổng đọc git của `service-repo-outline` (F05 R13, T-05-49): commit cấu hình như danh mục workflow của project, chỉ đọc object trong commit.
import { commitOf, filesAt, type GitClient, listPathsAt, readTextsAt, type SizedFile } from '@aidev/adapter-git';
import { ApiFailure, apiError, type Db } from '@aidev/contracts';
import { configRef } from '@aidev/service-config';
import { createProjectStore } from '@aidev/service-project';
import type { RepoPort } from '@aidev/service-repo-outline';
import { commandFiles } from './plugin-snapshot.ts';

export function repoOutlinePort({ git, db }: { git: GitClient; db: Db }): RepoPort {
  const store = createProjectStore(db);
  return {
    commands: commandFiles,
    async open(projectId) {
      const row = store.getActive(projectId);
      if (!row) throw new ApiFailure(apiError('not_found', 'Không có project', { reason: 'project_not_found' }));
      const { remote, baseBranch, lastFetchAt } = row.meta;
      const sha = await commitOf(git, row.path, configRef({ remote, baseBranch, lastFetchAt }));
      if (sha === null) return null;
      return {
        sha,
        paths: () => listPathsAt(git, row.path, sha),
        files: (want) => filesAt(git, row.path, sha, want),
        read: (files) => readTextsAt(git, row.path, files as readonly SizedFile[]),
      };
    },
  };
}
