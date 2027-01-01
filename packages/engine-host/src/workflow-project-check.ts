// Cổng "Kiểm tra theo project" của `workflow.validate` (F05 R11, AC-05-14; T-05-21): phần cấu hình của cổng tạo session, đọc ở commit
// cấu hình như Xem trước với base mặc định. Không fetch, không ghi.
import { ApiFailure, apiError, type Db } from '@aidev/contracts';
import { configGate, createProjectStore } from '@aidev/service-project';
import { workspaceOf } from '@aidev/service-workflow-catalog';
import type { ProjectCheckPorts } from '@aidev/service-workflow-library';
import { gitConfigReader } from './config.ts';
import { previewBase } from './preview.ts';
import type { EngineGit } from './runtime.ts';

export function projectConfigCheck({ git, db, appVersion, onError }: {
  git: EngineGit; db: Db; appVersion: string | undefined; onError: (err: unknown) => void;
}): NonNullable<ProjectCheckPorts['config']> {
  const store = createProjectStore(db);
  const config = gitConfigReader(git, onError);
  return async (projectId, workflow) => {
    const row = store.getActive(projectId);
    if (!row) throw new ApiFailure(apiError('not_found', 'Không có project', { reason: 'project_not_found' }));
    // Có worktree: commit cấu hình là base của session. Chưa fetch lần nào → commit cấu hình mặc định của project.
    const at = workspaceOf(workflow) === 'worktree' ? (await previewBase(git.git, row, undefined))?.sha : undefined;
    const { constraints, checks, checksRead } = await configGate(config, row, workflow, appVersion, at);
    return { at, constraints, checks, checksProblem: checksRead?.message ?? null, ...(checksRead ? { checksFile: checksRead.path } : {}), checkNames: Object.keys(checksRead?.file?.checks ?? {}) };
  };
}
