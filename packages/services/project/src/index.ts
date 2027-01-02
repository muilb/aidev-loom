// @aidev/service-project — đăng ký và quản lý project (F12 R1–R4, R22). Kiểm repo qua cổng `RepoInspector` (adapters/git),
// đọc `.aidev/` ở commit cấu hình qua cổng `ConfigGitPort` của `service-config` (engine-host ghép adapters/git + parse YAML).
import type { ApiOutput, Project, ProjectSettingsPatch, TrustInfo } from '@aidev/contracts';
import type { KernelRouter, KernelServices } from '@aidev/kernel';
import { type CleanupPort, cleanupWorktrees, deleteRemoteBranches, remoteBranches } from '@aidev/service-project-cleanup';
import { type ChecksFilePort, type RepoRootPort, type SelfTestPort, type TrialDeps, checkDraft, createCheckRuns, projectChecks, proposeChecks, selfTestChecks, trialChecks, writeChecksDraft } from '@aidev/service-project-checks';
import { confirmBase } from './confirm-base.ts';
import { confirmOrigin } from './origin-check.ts';
import { assertBaseBranch, listProjects, projectsHealth, removeProject, requireActive, updateProject, withNewRemote } from './manage.ts';
import { projectFail, registerProject } from './register.ts';
import type { RepoInspector } from './repo-port.ts';
import { createProjectStore, isUsable, type ProjectRow, teamRefOf, toProject, withBaseBranch } from './store.ts';
import type { ConfigGitPort } from './trust-config.ts';
import { type TeamLock, readTeamLock } from './team-lock.ts';
import { grantTrust, refreshTrust, trustInfo } from './trust-flow.ts';

export type { GitIdentity, RepoInspection, RepoInspector } from './repo-port.ts';
export type { ConfigGitPort, ConfigReader, ConfigSnapshot, TrustReview } from './trust-config.ts';
export { extractCommands, trustDiff } from './trust-config.ts';
export { assertTrusted } from './trust-flow.ts';
export { configGate, createProjectGate } from './gate.ts';
export { grantWorkflowTrust, workflowFileTrust, workflowTrustGate, type WorkflowFileRead, type WorkflowFilesPort } from './workflow-trust.ts';
export { createProjectReadScope, type ReadScopeDeps } from './read-scope.ts';
export { readTeamLock } from './team-lock.ts';
export { type CleanupPort, type SessionWs, sessionWorkspaces } from '@aidev/service-project-cleanup';
export type { ChecksFilePort, RepoRootPort, SelfTestPort } from '@aidev/service-project-checks';
export type { ProjectGateDeps } from './gate.ts';
export type { BaseUnavailable, NamespaceTaken, PinnedBase, WorkspacePrecheckPort } from '@aidev/service-workspace-precheck';
export { commandsHash, sortCommands } from '@aidev/service-config';
import { registerConfigHandlers } from '@aidev/service-config';
// Cho `service-views` (cây session đọc tên / sức khoẻ project) và test của nó (ADR-013 §2).
export { createProjectStore, healthOf, newUlid } from './store.ts';

export interface ProjectDeps {
  /** Vắng = engine chưa nối adapters/git → command cần git trả `unsupported` reason `not_configured`. */
  repo?: RepoInspector;
  /** Vắng = chưa nối đọc `.aidev/` → tập lệnh cần tin cậy là tập rỗng. Cổng của `service-config` (T-12-15). */
  config?: ConfigGitPort;
  /** `app.getVersion()` để kiểm `requires` (T-12-44); vắng → `requires` có khai coi là không thoả (02 §3.9b). */
  appVersion?: string | undefined;
  /** Máy này có biến khai ở `pr.env` chưa (F10 R6e), cho tab Tổng quan. */
  envPresent?: ((name: string) => boolean) | undefined;
  /** Dọn worktree / branch remote (F10 R9); vắng → ba lệnh dọn dẹp trả `unsupported` reason `not_configured`. */
  cleanup?: CleanupPort | undefined;
  /** Kiểm ghi đè chuỗi agent trước khi ghi (AC-06-11, T-06-32; `implementerChainCheck`): ném → không ghi gì. Vắng = không kiểm. */
  /** Self-test check (F08 R7, T-08-09): worktree tạm + runner; vắng (hoặc vắng `config`) → `unsupported` reason `not_configured`. */
  selfTest?: SelfTestPort | undefined;
  /** Ghi nhật ký app. */
  onError?: ((err: unknown) => void) | undefined;
  /** Đọc file ở gốc repo để đề xuất `checks.yaml` (F08 R13, T-08-26); vắng → `unsupported` reason `not_configured`. */
  repoRoot?: RepoRootPort | undefined;
  /** Ghi `.aidev/checks.yaml` vào thư mục repo (F08 R16, T-08-30). */
  checksFile?: ChecksFilePort | undefined;
  checkRoles?: ((roles: NonNullable<NonNullable<ProjectSettingsPatch['agents']>['roles']>, field: string, projectId: string) => Promise<void>) | undefined;
}

function requireCleanup(deps: ProjectDeps): CleanupPort {
  if (!deps.cleanup) throw projectFail('unsupported', 'Engine chưa nối dọn dẹp git', { reason: 'not_configured' });
  return deps.cleanup;
}

function requireRepo(deps: ProjectDeps): RepoInspector {
  if (!deps.repo) throw projectFail('unsupported', 'Engine chưa nối kiểm repo git', { reason: 'not_configured' });
  return deps.repo;
}

export interface ProjectService {
  register(input: { path: string; name?: string | undefined }): Promise<ApiOutput<'project.register'>>;
  fetch(projectId: string): Promise<Project>;
  /** `project.trust` (F12 R2 / R2b). */
  trust(projectId: string, configSha: string | null, commandsHash: string): Promise<Project>;
  /** Đọc lại commit cấu hình (F12 R2b: "mỗi lần đọc commit cấu hình … tạo session"); luồng tạo session gọi trước `assertTrusted`. */
  refreshTrust(projectId: string): Promise<Project>;
  /** `project.trustInfo` (F12 R2, R2b): lệnh + hai hash ở commit cấu hình, chỉ git cục bộ. */
  trustInfo(projectId: string): Promise<TrustInfo>;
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
    const before = await withNewRemote(services.db, store, repo, requireRow(projectId));
    if (before.meta.remote === null || before.meta.baseBranch === null) {
      throw projectFail('invalid_input', 'Project không có remote / branch base', { reason: 'no_remote' });
    }
    // Hỏi trước khi fetch: branch đoán sai có thể không có trên `origin`, fetch lỗi mà người dùng vẫn thấy được lời nhắc.
    // Câu hỏi có hạn ngắn; hết hạn thì vẫn fetch với hạn dài, vì remote có thể chỉ chậm. Lần sau hỏi lại.
    await confirmBase(services, store, repo, before);
    // Đọc lại: người dùng có thể vừa đổi branch trong lúc hỏi.
    const row = requireRow(projectId);
    const got = await repo.fetchBranch(row.path, row.meta.baseBranch ?? before.meta.baseBranch);
    if (!got.ok) {
      // Ghi lại để badge "base có thể cũ" hiện (F12 R22, F10 R1c), rồi báo lỗi.
      const failedAt = services.now();
      services.db.tx(() => store.patch(row.id, () => ({ fetchFailedAt: failedAt })));
      throw projectFail('conflict', 'Fetch thất bại', { reason: 'fetch_failed', details: { why: got.why, text: got.text } });
    }
    const identity = await repo.identity(row.path);
    // Chỉ ghi khoá của fetch lên dòng đọc lại trong transaction: `project.update` chạy xen giữa không bị ghi đè.
    const lastFetchAt = services.now();
    const next = services.db.tx(() => store.patch(row.id, () => ({ lastFetchAt, fetchedBase: row.meta.baseBranch, fetchFailedAt: null, identity }))) ?? row;
    return toProject(await refreshTrust(services, store, deps.config, next));
  }

  return {
    register: (input) => registerProject(services, store, requireRepo(deps), deps.config, input),
    fetch,
    trust: (projectId, sha, hash) => grantTrust(services, store, deps.config, requireRow(projectId), sha, hash),
    refreshTrust: async (projectId) => toProject(await refreshTrust(services, store, deps.config, requireRow(projectId))),
    trustInfo: (projectId) => trustInfo(services, store, deps.config, requireRow(projectId)),
    require: (id) => toProject(requireRow(id)),
    get: (id) => {
      const r = store.getActive(id);
      return r ? { ...toProject(r), name: r.name } : undefined;
    },
  };
}

/** Đăng ký command / query project (README §5). `deps.repo` / `deps.config` do engine-host nối từ adapters/git. */
export function registerProjectHandlers(router: KernelRouter, deps: ProjectDeps = {}): void {
  const svc = createProjectService(router.services, deps);
  router.handle('project.register', (input) => svc.register(input));
  router.handle('project.fetch', async ({ projectId }) => ({ project: await svc.fetch(projectId) }));
  router.handle('project.trust', async ({ projectId, configSha, commandsHash }) => ({ project: await svc.trust(projectId, configSha, commandsHash) }));
  const store = createProjectStore(router.services.db);
  // Mỗi lần mở app một dòng; không ghi giá trị hỏng vì có thể là đường dẫn riêng.
  const broken = store.active().filter((row) => !isUsable(row)).length;
  if (broken > 0) deps.onError?.(new Error(`${broken} project không hiện vì id hoặc đường dẫn đã lưu không hợp lệ`));
  router.handle('project.update', async (input) => {
    // Đổi cấu hình → đọc ràng buộc nhóm trước (git, async); `updateProject` đọc lại dòng và ghi đồng bộ sau đó.
    const config = deps.config;
    // Đổi base cùng lệnh → ràng buộc của base mới (`origin/<base mới>`) quyết định, không phải của base cũ.
    let team: TeamLock | undefined;
    const roles = input.settings?.agents?.roles;
    // Tên base sai (`main~1`…) → từ chối trước khi đọc git (review #261).
    assertBaseBranch(input.baseBranch);
    if (input.settings !== undefined && config) {
      const row = requireActive(store, input.projectId);
      team = await readTeamLock(config, { ...row, meta: withBaseBranch(row.meta, input.baseBranch) }, row.meta.baseBranch);
    }
    if (roles) await deps.checkRoles?.(roles, 'settings.agents.roles', requireActive(store, input.projectId).id);
    return { project: updateProject(router.services, store, input, team) };
  });
  router.handle('project.confirmOrigin', async (input) => ({
    project: toProject(await confirmOrigin(router.services, store, requireRepo(deps), requireActive(store, input.projectId), input)),
  }));
  router.handle('project.remove', ({ projectId }) => {
    removeProject(router.services, store, projectId);
    return { ok: true as const };
  });
  router.handle('projects.list', () => listProjects(router.services, store));
  router.handle('projects.health', ({ projectId }) => projectsHealth(router.services, store, deps, projectId));
  router.handle('project.trustInfo', ({ projectId }) => svc.trustInfo(projectId));
  // Dọn dẹp (F10 R9, Q-F10-2): kiểm cổng trước, rồi project còn trong app.
  const services = router.services;
  router.handle('project.cleanupWorktrees', (input) => cleanupWorktrees(services, requireCleanup(deps), requireActive(store, input.projectId), input));
  router.handle('project.remoteBranches', (input) => remoteBranches(services, requireCleanup(deps), requireActive(store, input.projectId), input));
  router.handle('project.deleteRemoteBranches', (input) =>
    deleteRemoteBranches(services, requireCleanup(deps), requireActive(store, input.projectId), input),
  );
  const checkRuns = createCheckRuns();
  router.handle('project.selfTestChecks', (input) => {
    const { selfTest: port, config: git } = deps;
    if (!port || !git) throw projectFail('unsupported', 'Engine chưa nối Self-test', { reason: 'not_configured' });
    const row = requireActive(store, input.projectId);
    const { id, path, meta } = row;
    const { draft } = input;
    const record: TrialDeps['record'] = (payload) => services.events.transact((emit) => void emit({ type: 'checks_draft_tested', actor: 'user', payload }));
    return checkRuns.run(id, (signal) => draft
      ? trialChecks({ port, config: git, record }, { ...teamRefOf(row), id }, draft, signal)
      : selfTestChecks(port, git, { id, path, trusted: meta.trustedCommands }, input, signal));
  });
  router.handle('project.cancelSelfTest', ({ projectId }) => ({ cancelled: checkRuns.cancel(projectId) }));
  router.handle('project.proposeChecks', ({ projectId }) => {
    if (!deps.repoRoot || !deps.config) throw projectFail('unsupported', 'Engine chưa nối đọc file của repo', { reason: 'not_configured' });
    return proposeChecks(deps.repoRoot, deps.config, teamRefOf(requireActive(store, projectId)));
  });
  router.handle('project.checkDraft', ({ projectId, yaml }) => {
    if (!deps.repoRoot || !deps.config) throw projectFail('unsupported', 'Engine chưa nối đọc file của repo', { reason: 'not_configured' });
    return checkDraft(deps.repoRoot, deps.config, teamRefOf(requireActive(store, projectId)), yaml);
  });
  router.handle('project.writeChecksDraft', ({ projectId, yaml, draftHash }) => {
    if (!deps.checksFile) throw projectFail('unsupported', 'Engine chưa nối ghi file vào repo', { reason: 'not_configured' });
    return writeChecksDraft(deps.checksFile, requireActive(store, projectId).path, { yaml, draftHash });
  });
  // `project.config` thuộc `service-config` (T-12-17), `project.checks` thuộc `service-project-checks` (ADR-029); nối ở đây vì chỉ
  // `service-project` biết project.
  const config = deps.config;
  if (config) {
    const project = (id: string) => {
      const row = store.getActive(id);
      return row && teamRefOf(row);
    };
    registerConfigHandlers(router, { git: config, appVersion: deps.appVersion, envPresent: deps.envPresent, project });
    router.handle('project.checks', ({ projectId }) => projectChecks({ git: config, project, file: deps.checksFile }, projectId));
  }
}
