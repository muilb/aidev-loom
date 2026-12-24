// Commit cấu hình cho các query memory, và query `memory.lint` (F15 R21, §6; T-15-13): kho ở commit cấu hình hiện tại của project,
// không đọc working tree, không fetch.
import { ApiFailure, MEMORY_PAGE_MAX, type ApiInput, type ApiOutput, type ProjectMemorySettings } from '@aidev/contracts';
import { fail, type RepoFiles } from '@aidev/service-memory-retrieval';
import { lintStore } from './lint.ts';
import type { TeamSource } from './team-source.ts';

/**
 * Repo và commit cấu hình của project (02 §3.9). null = không có project; `configSha` null = ref cấu hình không có ở máy này.
 * `settings` = phần `memory` của cài đặt project trên máy (F12 R3b, T-12-33); vắng = không ghi đè gì.
 */
export type ConfigCommit = (projectId: string) => Promise<{ root: string; configSha: string | null; settings?: ProjectMemorySettings } | null>;
export interface StoreAt { projectId: string; root: string; configSha: string; settings: ProjectMemorySettings }

type OnError = ((err: unknown) => void) | undefined;
interface LintDeps {
  team: TeamSource | undefined;
  files: RepoFiles | undefined;
  commit: ConfigCommit | undefined;
  onError: OnError;
}

export const notConfigured = () => fail('unsupported', 'not_configured', 'Engine chưa nối git cho memory');

/** Chạy `read` ở commit cấu hình. Không đọc được → lỗi `memory_unreadable`, không trả kết quả rỗng; lỗi có mã riêng giữ nguyên. */
export async function atConfig<T>(commit: ConfigCommit, projectId: string, onError: OnError, read: (at: StoreAt) => Promise<T>): Promise<T> {
  const at = await commit(projectId);
  if (at === null) throw fail('not_found', 'project_not_found', 'Không có project');
  const { root, configSha, settings = {} } = at;
  if (configSha === null) throw fail('not_found', 'config_commit_not_found', 'Không có commit cấu hình của project ở máy này');
  try {
    return await read({ projectId, root, configSha, settings });
  } catch (err) {
    if (err instanceof ApiFailure) throw err;
    onError?.(err);
    throw fail('internal', 'memory_unreadable', `Không đọc được kho memory ở commit ${configSha.slice(0, 12)}`);
  }
}

export function lintHandler({ team, files, commit, onError }: LintDeps): (input: ApiInput<'memory.lint'>) => Promise<ApiOutput<'memory.lint'>> {
  return async ({ projectId }) => {
    if (!team || !files || !commit) throw notConfigured();
    return atConfig(commit, projectId, onError, async (at) => {
      const { treeHash, units, issues } = await lintStore(team, files, at);
      return { treeHash, units, issues: issues.slice(0, MEMORY_PAGE_MAX), truncated: issues.length > MEMORY_PAGE_MAX };
    });
  };
}
