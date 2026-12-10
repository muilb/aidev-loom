// kernel/project — đăng ký và quản lý project (F12 R1–R4, R22). Kiểm repo qua cổng `RepoInspector` (adapters/git).
import type { ApiOutput, Project } from '@aidev/contracts';
import type { KernelRouter, KernelServices } from '../services.ts';
import { listProjects, projectsHealth, removeProject, updateProject } from './manage.ts';
import { projectFail, registerProject } from './register.ts';
import type { RepoInspector } from './repo-port.ts';
import { createProjectStore, type ProjectRow, toProject } from './store.ts';

export type { GitIdentity, RepoInspection, RepoInspector } from './repo-port.ts';
export { commandsHash, sortCommands } from './trust.ts';

export interface ProjectDeps {
  /** Vắng = engine chưa nối adapters/git → command cần git trả `unsupported` reason `not_configured`. */
  repo?: RepoInspector;
}

function requireRepo(deps: ProjectDeps): RepoInspector {
  if (!deps.repo) throw projectFail('unsupported', 'Engine chưa nối kiểm repo git', { reason: 'not_configured' });
  return deps.repo;
}

export interface ProjectService {
  register(input: { path: string; name?: string | undefined }): Promise<ApiOutput<'project.register'>>;
  fetch(projectId: string): Promise<Project>;
  /** Project còn trong app; vắng → `not_found`. Luồng khác dùng khi tạo session (F02). */
  require(projectId: string): Project;
  get(projectId: string): Project | undefined;
}

export function createProjectService(services: Pick<KernelServices, 'db' | 'events' | 'now'>, deps: ProjectDeps = {}): ProjectService {
  const store = createProjectStore(services.db);

  function requireRow(projectId: string): ProjectRow {
    const row = store.getActive(projectId);
    if (!row) throw projectFail('not_found', 'Không có project', { reason: 'project_not_found' });
    return row;
  }

  async function fetch(projectId: string): Promise<Project> {
    const repo = requireRepo(deps);
    const row = requireRow(projectId);
    if (row.meta.remote === null || row.meta.baseBranch === null) {
      throw projectFail('invalid_input', 'Project không có remote / branch base', { reason: 'no_remote' });
    }
    if (!(await repo.fetchBranch(row.path, row.meta.baseBranch)).ok) throw projectFail('conflict', 'Fetch thất bại', { reason: 'fetch_failed' });
    const identity = await repo.identity(row.path);
    const next: ProjectRow = { ...row, meta: { ...row.meta, lastFetchAt: services.now(), identity } };
    services.db.tx(() => store.save(next));
    return toProject(next);
  }

  return {
    register: (input) => registerProject(services, store, requireRepo(deps), input),
    fetch,
    require: (id) => toProject(requireRow(id)),
    get: (id) => {
      const r = store.getActive(id);
      return r ? toProject(r) : undefined;
    },
  };
}

/** Đăng ký command / query project (README §5). `deps.repo` do engine-host nối từ adapters/git. */
export function registerProjectHandlers(router: KernelRouter, deps: ProjectDeps = {}): void {
  const svc = createProjectService(router.services, deps);
  router.handle('project.register', (input) => svc.register(input));
  router.handle('project.fetch', async ({ projectId }) => ({ project: await svc.fetch(projectId) }));
  const store = createProjectStore(router.services.db);
  router.handle('project.update', (input) => ({ project: updateProject(router.services, store, input) }));
  router.handle('project.remove', ({ projectId }) => {
    removeProject(router.services, store, projectId);
    return { ok: true as const };
  });
  router.handle('projects.list', () => listProjects(router.services, store));
  router.handle('projects.health', ({ projectId }) => projectsHealth(router.services, store, deps.repo, projectId));
}
