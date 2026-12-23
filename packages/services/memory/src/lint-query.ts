// Query `memory.lint` (F15 R21, §6; T-15-13): kho ở commit cấu hình hiện tại của project, không đọc working tree, không fetch.
import { ApiFailure, apiError, MEMORY_PAGE_MAX, type ApiErrorCode, type ApiInput, type ApiOutput } from '@aidev/contracts';
import { lintStore, type RepoFiles } from './lint.ts';
import type { TeamSource } from './team-source.ts';

/** Repo và commit cấu hình của project (02 §3.9). null = không có project; `configSha` null = ref cấu hình không có ở máy này. */
export type ConfigCommit = (projectId: string) => Promise<{ root: string; configSha: string | null } | null>;

interface LintDeps {
  team: TeamSource | undefined;
  files: RepoFiles | undefined;
  commit: ConfigCommit | undefined;
  onError: ((err: unknown) => void) | undefined;
}

const fail = (code: ApiErrorCode, reason: string, message: string) => new ApiFailure(apiError(code, message, { reason }));

/** Kho không đọc được → lỗi `memory_unreadable`, không trả danh sách rỗng. */
export function lintHandler({ team, files, commit, onError }: LintDeps): (input: ApiInput<'memory.lint'>) => Promise<ApiOutput<'memory.lint'>> {
  return async ({ projectId }) => {
    if (!team || !files || !commit) throw fail('unsupported', 'not_configured', 'Engine chưa nối git cho memory');
    const at = await commit(projectId);
    if (at === null) throw fail('not_found', 'project_not_found', 'Không có project');
    const { root, configSha } = at;
    if (configSha === null) throw fail('not_found', 'config_commit_not_found', 'Không có commit cấu hình của project ở máy này');
    try {
      const { treeHash, units, issues } = await lintStore(team, files, { root, configSha });
      return { treeHash, units, issues: issues.slice(0, MEMORY_PAGE_MAX), truncated: issues.length > MEMORY_PAGE_MAX };
    } catch (err) {
      onError?.(err);
      throw fail('internal', 'memory_unreadable', `Không đọc được kho memory ở commit ${configSha.slice(0, 12)}`);
    }
  };
}
